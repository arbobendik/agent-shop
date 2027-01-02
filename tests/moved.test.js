// The lock of a session that moves to another machine.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, renameSync, rmdirSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { at, ENVIRONMENT, ID, put, root, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
const { claim, startSession } = await import("../server/gate.js"), { deliver } = await import("../server/messages.js"), { newJob } = await import("../server/jobs.js")
const { wipe } = await import("../server/wipe.js"), { wipeList } = await import("../server/wipe-list.js")
const { bringBack, clearMoved, movedAs, movedDoubt, putAside, readMoved, setMoved } = await import("../server/moved.js")
const { newTranscript, readOn } = await import("../server/transcript.js"), { applySettings, record } = await import("../server/sessions.js")
applySettings({ buttons: true, chat: true, environment: ENVIRONMENT })
after(() => setTimeout(process.exit, 500).unref())
const transcript = number => `claude/projects/p/${ID(number)}.jsonl`, aside = number => `home/moved/${ID(number)}.records/p/${ID(number)}`
async function known(number) {
    session(number, at(`w${number}`))
    await readOn(record(ID(number)).transcript = newTranscript(at(transcript(number))), () => {})
}
const refused = { status: 409, message: "This session was moved to harbour." }

test("nobody starts, wakes or messages a locked session, and no job begins with it", async () => {
    await known(1)
    await setMoved(ID(1), "away", { machine: "harbour", container: "a1" })
    const { since, ...rest } = await movedAs(ID(1))
    assert.deepEqual([rest, Date.now() - since < 5000], [{ v: 1, state: "away", machine: "harbour", container: "a1", folder: null, ended: [], toEnd: [] }, true])
    assert.deepEqual(await claim(ID(1)), { ok: false, moved: refused.message })
    await assert.rejects(startSession({ id: ID(1), folder: at("w1"), model: "m", effort: "low", mode: "default", wrapped: false, prompt: "x", resume: true }), refused)
    await assert.rejects(deliver(ID(1), "hello", { his: true, wanted: () => true }), refused)
    for (const kind of ["wipe", "copy", "swap"]) await assert.rejects(newJob(kind, { session: ID(1), name: "one" }), refused)
    const program = spawnSync(process.execPath, [join(import.meta.dirname, "../panel/start"), "/bin/false", `--resume=${ID(1)}`], { encoding: "utf8", env: { ...process.env, AGENT_SHOP_HOME: join(root, "home") } })
    assert.deepEqual([program.status, program.stderr], [1, `agent-shop: session ${ID(1)} isn't started: ${refused.message}\n`])
})

test("a deletion that was open already ends and deletes nothing of it", async () => {
    await known(5)
    const { name, folder, process, projects, delete: found } = await wipeList(ID(5)), agreed = found.map(({ path }) => path)
    await setMoved(ID(5), "leaving", { machine: "harbour" })
    await assert.rejects(wipe({ id: ID(5), name, folder, process, projects, agreed }), { message: /^Nothing is ended or deleted: This session is being moved to harbour\.$/ })
    assert.ok(there(transcript(5)))
})

test("the file alone locks, whatever is in it, and without it the session is free again", async () => {
    for (const text of ["", "{", "null", '{"state":"constructor"}']) {
        put(`home/moved/${ID(2)}`, text)
        assert.equal(await movedDoubt(ID(2)), "This session is locked, because it is being moved.")
    }
    mkdirSync(at(`home/moved/${ID(9)}`))
    assert.equal(await movedDoubt(ID(9)), "This session is locked, because it is being moved.")
    await setMoved(ID(2), "arriving")
    const locked = await readMoved()
    assert.deepEqual([locked.get(ID(2)).state, locked.get(ID(9)).text, locked.has(ID(3))], ["arriving", await movedDoubt(ID(9)), false])
    assert.match((await claim(ID(2))).moved, /being moved here/)
    await clearMoved(ID(2))
    assert.deepEqual([await movedDoubt(ID(2)), (await claim(ID(2))).ok], [null, true])
})

test("its records go aside and come back whole, also after an interruption, and never over something", async () => {
    await known(3)
    const text = readFileSync(at(transcript(3)), "utf8")
    put(`claude/projects/p/${ID(3)}/subagents/agent-1.jsonl`, "sub")
    put(`claude/projects/p/${ID(4)}.jsonl`, "another one")
    // Interrupted after the transcript.
    mkdirSync(at(`home/moved/${ID(3)}.records/p`), { recursive: true })
    renameSync(at(transcript(3)), at(`${aside(3)}.jsonl`))
    await putAside(ID(3))
    assert.deepEqual([there(transcript(3)), there(`claude/projects/p/${ID(3)}`), there(transcript(4)), readFileSync(at(`${aside(3)}.jsonl`), "utf8")], [false, false, true, text])
    mkdirSync(at(`claude/projects/p/${ID(3)}`))
    await assert.rejects(bringBack(ID(3)), /is there already, so nothing is put over it/)
    assert.ok(there(`${aside(3)}.jsonl`) && there(`${aside(3)}/subagents/agent-1.jsonl`))
    rmdirSync(at(`claude/projects/p/${ID(3)}`))
    await bringBack(ID(3))
    await bringBack(ID(3))
    assert.deepEqual([readFileSync(at(transcript(3)), "utf8"), readFileSync(at(`claude/projects/p/${ID(3)}/subagents/agent-1.jsonl`), "utf8"), there(`home/moved/${ID(3)}.records`)], [text, "sub", false])
})
