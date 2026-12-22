// A swap within one folder: its .agent is the successor's own ground, so it stays unless he ticked it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { appendFileSync } from "node:fs"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, session, there } from "./world.js"

// The service's own watching would keep this process alive.
after(() => void setTimeout(process.exit, 500).unref())
put("home/hierarchy.json", "{}")
put("home/settings.json", '{"buttons":true}')
await import("../server/copy.js")
const { resumeJobs } = await import("../server/jobs.js")
const { applySettings, onChange, sessionOfId } = await import("../server/sessions.js"), { giveAnswer } = await import("../server/waiting.js"), { start } = await import("../server/watch.js")
const { wipeList } = await import("../server/wipe-list.js"), { seenIn } = await import("../server/wipe.js")
await start()

const until = async (test, ms = 15_000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(20)
    assert.ok(test(), `not within ${ms} ms: ${test}`)
}
const file = number => at(`claude/projects/p/${ID(number)}.jsonl`)
const answers = (number, folder) => {
    session(number, folder)
    appendFileSync(file(number), `${JSON.stringify({ type: "assistant", sessionId: ID(number), effort: "low", timestamp: new Date().toISOString(), message: { id: "n", model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "Ready." }] } })}\n`)
}
const asked = job => sessionOfId(job.session)?.job?.needs ?? null
const isGone = ({ session }) => !there(`claude/projects/p/${session}.jsonl`), has = (number, name) => there(`T${number}/.agent/${name}`)

// A swap as it lies on the disk at the question whether the new session works. The old session is number, the new one number + 1;
// before the new one's start the folder had HANDOVER.md, after it new.md. `job` is what differs.
async function onDisk(number, job, successorIn = `T${number}`) {
    const folder = at(`T${number}`), id = randomUUID()
    answers(number, folder)
    put(`T${number}/.agent/HANDOVER.md`)
    await until(() => sessionOfId(ID(number))?.model)
    const seen = seenIn(await wipeList(ID(number)))
    await wait(50)
    const startedAt = Date.now()
    await wait(50)
    put(`T${number}/.agent/new.md`)
    answers(number + 1, at(successorIn))
    await until(() => sessionOfId(ID(number + 1))?.model)
    const whole = { id, kind: "swap", session: ID(number), name: "old", folder, manager: null, step: "confirming", text: "t", words: "w", files: at(`home/jobs/${id}`), newSession: ID(number + 1),
        newFolder: at(successorIn), newTranscript: file(number + 1), startedAt, started: true, sent: false, sending: false, agreed: seen.seen, ...seen, ...job }
    put(`home/jobs/${id}/goal.md`)
    put(`home/jobs/${id}.json`, JSON.stringify(whole))
    return whole
}

test("under way since before the choice: .agent stays whole, and nobody is asked about it", async () => {
    const plain = await onDisk(10), grown = await onDisk(20), cut = await onDisk(30, { step: "deleting", deleting: true, projects: ["p"], process: null })
    assert.ok(plain.agreed.includes(at("T10/.agent")))
    session(29, at("T20"))
    await until(() => sessionOfId(ID(29)))
    await resumeJobs()
    await until(() => asked(plain) === "confirm" && asked(grown) === "confirm")
    for (const { id } of [plain, grown]) await giveAnswer(id, "confirm", true)
    await until(() => [plain, grown, cut].every(isGone))
    for (const number of [10, 20, 30]) assert.ok(has(number, "HANDOVER.md") && has(number, "new.md") && there(`claude/projects/p/${ID(number + 1)}.jsonl`))
})

test("'I have looked myself' after a manager that didn't confirm follows the same rule", async () => {
    session(49, at("boss"))
    await until(() => sessionOfId(ID(49)))
    const job = await onDisk(40, { manager: { id: ID(49), name: "boss" }, confirmed: { hash: "x", from: 0, since: Date.now() }, step: "confirming" })
    await resumeJobs()
    await until(() => asked(job) === "missing")
    // The manager would be told of the deletion by a real process.
    onChange(({ type, job }) => type === "job" && job.step === "telling" && applySettings({ buttons: false }))
    await giveAnswer(job.id, "missing", { choice: "write" })
    await until(() => isGone(job) && !there(`home/jobs/${job.id}.json`))
    assert.ok(has(40, "HANDOVER.md") && has(40, "new.md"))
})
