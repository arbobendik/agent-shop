import assert from "node:assert/strict"
import { appendFileSync, statSync } from "node:fs"
import { test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, session } from "./world.js"

const { isDecision, newDecision, proofReader } = await import("../server/approvals.js")
const { record } = await import("../server/sessions.js"), { newTranscript } = await import("../server/transcript.js"), { inTurn } = await import("../server/queue.js")
session(1, at("M"))
const file = at(`claude/projects/p/${ID(1)}.jsonl`), job = { id: ID(2), session: ID(3), name: "x", manager: { id: ID(1) }, files: at("M") }
record(ID(1)).transcript = newTranscript(file)

const call = (path, content, more = {}) => ({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: `t${content}`, name: "Write", input: { file_path: path, content } }] }, ...more })
const result = (content, failed = false) => ({ type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result", tool_use_id: `t${content}`, is_error: failed, content: "x" }] } })
const add = (...entries) => appendFileSync(file, entries.map(entry => `${JSON.stringify(entry)}\n`).join(""))

test("only the hash of a code is on the disk, and an earlier code doesn't count any more", async () => {
    const first = (await newDecision(job, "approved")).split("/").at(-1), second = (await newDecision(job, "approved")).split("/").at(-1)
    const isIt = isDecision(job, "approved")
    assert.deepEqual([isIt(first), isIt(second), isIt("approved-x.md"), isIt("goal.md"), isDecision(job, "confirmed")(second)], [false, true, false, false, false])
    assert.ok(!JSON.stringify(job).includes(second.slice("approved-".length, -".md".length)))
})

test("a text counts only if the manager's own Write call, after the message, wrote exactly it", async () => {
    const path = await newDecision(job, "approved"), { from, since } = job.approved
    assert.equal(from, statSync(file).size)
    const read = async more => (await proofReader(path, file, { from, since, ...more })()).written, goingOn = proofReader(path, file, { from, since }), written = async () => {
        const { written } = await goingOn()
        assert.equal(written, await read())
        return written
    }
    add(call(path, "failed"), result("failed", true), call(path, "helper", { isSidechain: true }), result("helper"), call("/elsewhere", "other"), result("other"), call(path, "open"))
    add({ ...call(path, "said"), type: "user" }, { type: "user", timestamp: new Date().toISOString(), message: { content: `I wrote ${path}` } })
    assert.equal(await written(), null)
    add(call(path, "mine"), result("mine"))
    assert.equal(await written(), "mine")
    assert.equal(await read({ from: statSync(file).size }), null)
    assert.equal(await read({ from: 0, since: Date.now() + 1000 }), null)
})

test("the manager's transcript is read only when no other is: all share one buffer", async () => {
    let end, isRead = false
    inTurn(() => new Promise(resolve => { end = resolve }))
    const reading = proofReader("x", file, { from: 0, since: 0 })().then(() => { isRead = true })
    await wait(200)
    assert.equal(isRead, false)
    end()
    await reading
})
