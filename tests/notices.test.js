// Managers on another machine than their people: the stand-in for the program that connects to it, and an agent-shop of a few lines there.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, putWhole, session } from "./world.js"

put("home/hierarchy.json", "{}")
const { setMachines } = await import("../server/machines.js")
const { managerAs, notify, readNotices, sendNotice } = await import("../server/notices.js")
const { applySettings, record, setHierarchy } = await import("../server/sessions.js")
const { newTranscript, readOn } = await import("../server/transcript.js")
const { wipeList } = await import("../server/wipe-list.js")
const { sourceOf } = await import("../server/copy.js")
const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(10)
    assert.ok(test(), String(test))
}
let slow = 0 // how long it takes to tell somebody there
const given = [], streams = new Set(), is = number => ({ id: ID(number), name: `s${number}`, state: "idle", title: null, folder: "/w", lastActivity: 1, stateSince: 1, facts: {}, show: {} })
const all = [is(1), is(2)], tellAll = () => streams.forEach(stream => stream.write(`${JSON.stringify({ type: "sessions", sessions: all, stream: 1 })}\n`))
const shop = createServer(async (request, response) => {
    if (request.url === "/") return response.end(`<meta name="agent-shop-secret" content="${"c".repeat(43)}">\n`)
    if (request.url === "/api/events") return streams.add(response) && tellAll()
    let body = ""
    for await (const chunk of request) body += chunk
    given.push([request.url, JSON.parse(body).text])
    await wait(slow)
    const isRefused = request.url.includes(ID(2))
    response.writeHead(isRefused ? 409 : 200).end(JSON.stringify(isRefused ? { error: "It is being deleted." } : { delivered: true }))
}).listen(0, "127.0.0.1")
await new Promise(resolve => shop.once("listening", resolve))
putWhole("net", JSON.stringify({ containers: { a1: { port: shop.address().port } } }))
const TIMES = { answer: 30_000, between: 15_000, pause: 700, longest: 700, end: 300 }, stop = () => process.kill(Number(readFileSync(at("net.pid"), "utf8")), "SIGKILL")
after(() => {
    setMachines({})
    shop.close()
    shop.closeAllConnections()
    setTimeout(process.exit, 500).unref()
})
await readNotices()
applySettings({ buttons: true })
setMachines({ harbour: { connect: [process.execPath, join(import.meta.dirname, "connect.js"), at("net")] } }, TIMES)
await until(() => managerAs(ID(1)))
const manager = managerAs(ID(1)), owed = () => JSON.parse(readFileSync(at("home/notices.json"), "utf8")).length

test("who has a manager there says so in the list of its deletion and in the record of its copy", async () => {
    session(9, at("work"))
    const line = { type: "assistant", sessionId: ID(9), cwd: at("work"), timestamp: new Date().toISOString(), effort: "low", message: { model: "m", stop_reason: "end_turn", content: [] } }
    put(`claude/projects/p/${ID(9)}.jsonl`, `${JSON.stringify({ ...line, type: "user", message: { role: "user", content: "x" } })}\n${JSON.stringify(line)}\n`)
    await readOn(record(ID(9)).transcript = newTranscript(at(`claude/projects/p/${ID(9)}.jsonl`)), () => {})
    setHierarchy({ parents: new Map([[ID(9), ID(1)]]), managers: new Map(), teamOf: new Map(), unread: [] })
    assert.deepEqual(manager, { id: ID(1), name: "s1", machine: "harbour", container: "a1" })
    assert.deepEqual((await wipeList(ID(9))).manager, manager)
    assert.deepEqual([sourceOf(ID(9)).manager, sourceOf(ID(9)).distant], [null, manager])
})

test("it is told by its own agent-shop, and a refusal from there is named", async () => {
    assert.equal(await notify(manager, "news"), "is told")
    assert.deepEqual(given, [[`/api/sessions/${ID(1)}/notice`, "news"]])
    assert.equal(await notify(managerAs(ID(2)), "news"), "isn't told: It is being deleted.")
})

test("while its machine is away or the buttons are off it is owed, and told once", async () => {
    given.length = 0
    stop()
    await until(() => !streams.size || [...streams].every(({ destroyed }) => destroyed))
    await wait(50)
    assert.equal(await notify(manager, "later"), "is told when harbour can be reached again")
    assert.equal(owed(), 1)
    await until(() => given.length)
    applySettings({ buttons: false })
    assert.equal(await notify(manager, "much later"), 'is told when "buttons" is switched on again')
    applySettings({ buttons: true })
    await until(() => given.length === 2)
    assert.deepEqual([given.map(([, text]) => text), owed()], [["later", "much later"], 0])
})

test("what is owed to several stays written down until each is told, and only the one that was on its way is in doubt after a restart", async () => {
    given.length = 0
    applySettings({ buttons: false })
    for (const text of ["one", "two", "three"]) await notify(manager, text)
    slow = 200
    applySettings({ buttons: true })
    await until(() => given.length === 1)
    const then = JSON.parse(readFileSync(at("home/notices.json"), "utf8"))
    assert.deepEqual(then.map(({ text, isSending = false }) => [text, isSending]), [["one", true], ["two", false], ["three", false]])
    await until(() => given.length === 3 && !owed())
    slow = 0
})

test("one of very many there is still found", async () => {
    all.push(...Array.from({ length: 260 }, (_, index) => ({ ...is(100 + index), state: "busy", lastActivity: 9 })))
    tellAll()
    await until(() => managerAs(ID(100)))
    assert.equal(await notify(manager, "x"), "is told")
    all.splice(2)
    tellAll()
    await until(() => !managerAs(ID(100)))
})

test("one that is gone there isn't told, and a notice must have words", async () => {
    all.shift()
    tellAll()
    await until(() => !managerAs(ID(1)))
    assert.equal(await notify(manager, "x"), "isn't told: it isn't there any more")
    for (const text of [undefined, " ", "x".repeat(20_001)]) await assert.rejects(sendNotice(null, null, [null, ID(9)], { text }), { status: 400 })
})
