import assert from "node:assert/strict"
import { appendFileSync, chmodSync, rmSync } from "node:fs"
import { test } from "node:test"
import { at, ID, living, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
const { newTranscript, readOn } = await import("../server/transcript.js"), { wipeList } = await import("../server/wipe-list.js"), { wipe } = await import("../server/wipe.js")
const { applySettings, record, setHierarchy } = await import("../server/sessions.js")
applySettings({ buttons: true })
setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread: [] })
const file = number => at(`claude/projects/p/${ID(number)}.jsonl`)

// Session number in W<number>, and a folder of somebody else.
async function known(number) {
    session(number, at(`W${number}`))
    for (const name of [`W${number}`, "foreign"]) put(`${name}/.agent/file`)
    await readOn(record(ID(number)).transcript = newTranscript(file(number)), () => {})
    return record(ID(number)).transcript
}
const agreed = ({ delete: found, keep, formerSessions, ...list }) => ({ ...list, agreed: found.map(({ path }) => path), former: [], kept: [] })
const untouched = number => there("foreign/.agent/file") && there(`W${number}/.agent/file`) && there(`claude/projects/p/${ID(number)}.jsonl`)

test("a wrong folder in the service: no list", async () => {
    const transcript = await known(1)
    transcript.folder = at("foreign")
    await assert.rejects(wipeList(ID(1)), { status: 409, message: `Nothing is listed or deleted: agent-shop took ${at("foreign")} for the session's folder, but its own transcript says ${at("W1")}.` })
    transcript.folder = at("W1")
    assert.ok((await wipeList(ID(1))).delete.some(({ path }) => path === at("W1/.agent")))
})

test("a wrong folder at the deletion: nothing goes, and its process lives on", async () => {
    await known(2)
    const process = await living(2, at("W2")), what = agreed(await wipeList(ID(2)))
    await assert.rejects(wipe({ ...what, folder: at("foreign"), agreed: [...what.agreed, at("foreign/.agent")] }), /^Error: Nothing is deleted: agent-shop took .*foreign for/)
    assert.ok(untouched(2) && process.exitCode === null && process.signalCode === null)
    process.kill()
})

test("the transcript changes while the process is being ended: the .agent isn't touched", async () => {
    await known(3)
    const process = await living(3, at("W3")), what = agreed(await wipeList(ID(3)))
    process.once("exit", () => session(3, at("elsewhere")))
    await assert.rejects(wipe(what), /W3\/\.agent isn't touched: agent-shop took .*W3 for/)
    assert.ok(untouched(3))
})

test("only entries with the session's own id count, and none of its helpers'", async () => {
    await known(4)
    const entry = more => `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "x" }, ...more })}\n`
    put(`claude/projects/p/${ID(4)}.jsonl`, "torn {\n" + entry({ sessionId: ID(9), cwd: at("foreign") }) + entry({ sessionId: ID(4), cwd: at("foreign"), isSidechain: true }))
    record(ID(4)).transcript.folder = at("foreign")
    await assert.rejects(wipeList(ID(4)), /says none\.$/)
    appendFileSync(file(4), entry({ sessionId: ID(4), cwd: at("W4") }))
    await assert.rejects(wipeList(ID(4)), /says .*W4\.$/)
})

test("a transcript that can't be read or isn't there: no list, no deletion", async () => {
    await known(5)
    const what = agreed(await wipeList(ID(5)))
    chmodSync(file(5), 0)
    await assert.rejects(wipeList(ID(5)), /can't be read \(EACCES\), so the session's folder isn't certain/)
    await assert.rejects(wipe(what), /^Error: Nothing is deleted: .*EACCES/)
    chmodSync(file(5), 0o600)
    assert.ok(untouched(5))
    rmSync(file(5))
    await assert.rejects(wipeList(ID(5)), /has no transcript/)
    assert.deepEqual(await wipe(what), [{ path: at("W5/.agent"), reason: "The session has no transcript, so its folder isn't certain." }])
    assert.ok(there("W5/.agent/file"))
})
