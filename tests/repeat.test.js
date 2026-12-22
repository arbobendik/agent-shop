import assert from "node:assert/strict"
import { test } from "node:test"
import { at, ID, session } from "./world.js"

const { mayRepeat } = await import("../server/messages.js"), { newTranscript, readOn } = await import("../server/transcript.js")
const { applySettings, record, setJob } = await import("../server/sessions.js"), { finishJob, isOpen, jobKind, newJob, resumeJobs, saveJob } = await import("../server/jobs.js")
session(1, at("R1"))
await readOn(record(ID(1)).transcript = newTranscript(at(`claude/projects/p/${ID(1)}.jsonl`)), () => {})
const yes = () => true
jobKind("test", () => new Promise(() => {}))

test("only if the sender still wants it", () => {
    assert.ok(mayRepeat(ID(1), { wanted: yes, his: false, kind: "headless" }))
    assert.ok(!mayRepeat(ID(1), { wanted: () => false, his: false, kind: "headless" }))
})

test("his own words don't restart a session he had open and closed, a job's message does", () => {
    for (const kind of ["editor", "terminal", "panel"]) assert.deepEqual([true, false].map(his => mayRepeat(ID(1), { wanted: yes, his, kind })), [false, true])
    assert.ok(mayRepeat(ID(1), { wanted: yes, his: true, kind: "headless" }) && mayRepeat(ID(1), { wanted: yes, his: true }))
})

test("never a session that is gone or is being deleted", () => {
    assert.ok(!mayRepeat(ID(2), { wanted: yes, his: false }))
    for (const job of [{ kind: "wipe", step: "failed" }, { kind: "swap", step: "deleting" }]) {
        setJob(ID(1), job)
        assert.ok(!mayRepeat(ID(1), { wanted: yes, his: false }))
    }
    setJob(ID(1), null)
})

test("a job is over when it is called off or has failed, and after a restart only the one read anew is open", async () => {
    applySettings({ buttons: true })
    const job = await newJob("test", { session: ID(1), name: "x" })
    assert.ok(isOpen(job))
    await resumeJobs()
    assert.ok(!isOpen(job))
    await finishJob(job, "Called off.")
    const failed = await newJob("test", { session: ID(1), name: "x" })
    await saveJob(failed, { step: "failed" })
    assert.ok(!isOpen(failed))
})
