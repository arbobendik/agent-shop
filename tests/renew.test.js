import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { after, test } from "node:test"
import { talk } from "../panel/lines.js"
import { ID } from "./world.js"

const { Panels } = await import("../panel/panels.js"), { CODE, SOCKETS } = await import("../panel/unit.js")
mkdirSync(SOCKETS, { recursive: true })

// A folder's background process as the service hears it, with this code. does: message type: what it answers.
async function background(key, hello, does) {
    const heard = []
    const server = createServer(socket => {
        after(() => socket.destroy())
        const say = talk(socket.on("error", () => {}), message => {
            if (["actions", "holder"].includes(message.type)) return
            heard.push(message)
            for (const answer of does[message.type]?.(message) ?? []) say(answer)
        })
        say({ type: "hello", folder: `/${key}`, ...hello })
    })
    await new Promise(resolve => server.listen(join(SOCKETS, key), resolve))
    after(() => server.close())
    return heard
}
const panel = (name, session) => ({ panel: name, session })

test("after an update each background process with older code is asked to go, and only then", async () => {
    const left = { type: "left", panels: [{ ...panel("p1", ID(1)), state: { a: 1 }, tiles: ["t"] }, { ...panel("p2", null), tiles: [] }] }
    const old = await background("a", { pid: 1, code: "old", panels: [panel("p1", ID(1)), panel("p2", null)] }, { leave: () => [left] })
    const busy = await background("b", { pid: 2, code: "old", panels: [panel("p3", ID(3))] }, { leave: () => [{ type: "stays" }] })
    const same = await background("c", { pid: 3, code: CODE, panels: [panel("p4", ID(4))] }, {})
    const said = [], panels = new Panels(event => said.push(event)), start = performance.now()
    await panels.renewAll()
    assert.ok(performance.now() - start < 1000)
    assert.deepEqual([old, busy, same], [[{ type: "leave", atOnce: true }], [{ type: "leave", atOnce: true }], []])
    assert.deepEqual(said, [{ type: "renewed", panel: "p1" }, { type: "closed", panel: "p2" }])
    assert.deepEqual([...panels.kept], [[ID(1), { state: { a: 1 }, tiles: ["t"] }]])
    assert.deepEqual(panels.list().map(({ panel }) => panel), ["p3", "p4"])
    // Begun by the service before this one, and heard of late.
    const late = await background("f", { pid: 5, code: "old", panels: [] }, { leave: () => [{ type: "left", panels: [] }] })
    await panels.add("f").connect(join(SOCKETS, "f"))
    while (!late.length) await new Promise(setImmediate)
    assert.deepEqual(late, [{ type: "leave", atOnce: false }])
})

test("one from before it could be asked goes when its chats close, but never with a session in it", async () => {
    let closed = 0
    const does = { close: ({ panel }) => [{ type: "gone", panel }, ...(++closed % 2 ? [] : [{ type: "ending" }])] }
    // This test is the session's process, and what started it the background process.
    const free = await background("d", { pid: 4, panels: [panel("p5", ID(5)), panel("p6", ID(6))] }, does)
    const busy = await background("e", { pid: process.ppid, panels: [panel("p7", ID(7)), panel("p8", ID(8))] }, does)
    const said = [], panels = new Panels(event => said.push(event))
    // What a session has left running in the unit.
    const job = spawn("sleep", ["300"])
    let left = [job.pid]
    panels.besides = pid => pid === 4 ? left : []
    panels.noteHolder(ID(7), { pid: process.pid, kind: "panel", state: "idle" })
    await panels.renewAll()
    assert.deepEqual([free, busy], [[], []])
    const gone = new Promise(resolve => (panels.emit = event => said.push(event) && event.panel === "p6" && resolve()))
    left = []
    job.kill()
    await gone
    assert.deepEqual([free.map(({ panel }) => panel), busy], [["p5", "p6"], []])
    assert.deepEqual(said.filter(({ panel }) => ["p5", "p6"].includes(panel)), [{ type: "renewed", panel: "p5" }, { type: "renewed", panel: "p6" }])
    const over = new Promise(resolve => (panels.emit = ({ panel }) => panel === "p8" && resolve()))
    panels.noteHolder(ID(7), null)
    await over
    assert.deepEqual(busy.map(({ panel }) => panel), ["p7", "p8"])
})
