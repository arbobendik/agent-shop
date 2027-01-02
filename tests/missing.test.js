import assert from "node:assert/strict"
import { appendFileSync, writeFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { test } from "node:test"
import { at, ID, session } from "./world.js"

const { jobKind, newJob } = await import("../server/jobs.js"), { goThrough, send } = await import("../server/job-steps.js"), { waitOrAsk } = await import("../server/missing.js")
const { applySettings, publish, record, sessionOfId } = await import("../server/sessions.js"), { newTranscript, readOn } = await import("../server/transcript.js")
const { Refusal } = await import("../server/requests.js"), { giveAnswer } = await import("../server/waiting.js"), { inTurn } = await import("../server/queue.js"), { endOf } = await import("../server/was-given.js"), { readAgain } = await import("../server/watch.js")
applySettings({ buttons: true })
const accept = text => {
    if (!text) throw new Refusal(400, "The text is empty.")
    return text
}
const until = async test => { while (!test()) await wait(20) }
// Until the page knows of the question: only then an answer is taken. The job itself has it before it is saved.
const asked = job => until(() => sessionOfId(job.session).job?.needs)

// A job that waits for a file of session number; its manager is session number + 1.
async function waiting(number, state, others = []) {
    for (const one of [number, number + 1]) {
        session(one, at(`M${one}`))
        await inTurn(() => readOn(record(ID(one)).transcript = newTranscript(at(`claude/projects/p/${ID(one)}.jsonl`)), () => {}))
    }
    const file = at(`claude/projects/p/${ID(number)}.jsonl`)
    appendFileSync(file, `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { model: "m", content: [{ type: "text", text: "Not your request." }] } })}\n`)
    const set = (one, state) => {
        record(ID(one)).holder = state === "ended" ? null : { state, kind: "editor", startedAt: 1, stateSince: 1 }
        publish(ID(one))
    }
    set(number, state)
    set(number + 1, others.length ? "busy" : "idle")
    const got = {}
    let count = 0
    const write = () => {
        count++
        return "x"
    }
    jobKind(`wait-${number}`, goThrough([["writing", "awaited", async job => {
        job.files = at(`M${number}`)
        Object.assign(got, await waitOrAsk(job, { who: { id: ID(number), name: "agent" }, role: "agent", what: "text", isIt: name => name === "goal.md", others, write, accept }))
    }]], () => "Done."))
    const job = await newJob(`wait-${number}`, { session: ID(number), name: "agent" })
    return { job, got, set, written: () => count }
}

test("a turn that is over without the file becomes a question", { concurrency: true }, async t => {
    await Promise.all([
        t.test("with the last words; the file that comes after all closes it", async () => {
            const { job, got } = await waiting(1, "idle")
            await asked(job)
            assert.deepEqual([job.needs, job.text, job.missing.answer, job.missing.asMe], ["missing", "agent ended its turn without writing it", "Not your request.", false])
            await assert.rejects(giveAnswer(job.id, "missing", { choice: "as-me" }), { status: 400 })
            writeFileSync(at("M1/goal.md"), "late")
            await until(() => got.path)
            assert.deepEqual([got.text, job.needs, job.text], ["late", null, "awaited"])
        }),
        t.test("what he writes himself is checked, and a refusal leaves the question open", async () => {
            const { job, got } = await waiting(3, "ended")
            await asked(job)
            assert.equal(job.missing.asMe, true)
            await assert.rejects(giveAnswer(job.id, "missing", { choice: "write", text: "" }), { status: 400 })
            assert.equal(job.needs, "missing")
            await giveAnswer(job.id, "missing", { choice: "write", text: "mine" })
            await until(() => got.his)
            assert.equal(got.his, "mine")
        }),
        t.test("asked as him where that can't work: once, then the job ends with the reason", async () => {
            const { job, written } = await waiting(11, "ended")
            await asked(job)
            await giveAnswer(job.id, "missing", { choice: "as-me" })
            await until(() => job.step === "failed")
            assert.equal(written(), 1)
            assert.match(job.error, /effort of this session isn't known/)
        }),
        t.test("a session that waits for an answer itself is named so, as long as it does", async () => {
            const { job, got, set } = await waiting(5, "waiting"), shown = () => (({ text, needs, missing }) => [text, needs, missing.waits])(sessionOfId(ID(5)).job)
            await asked(job)
            assert.deepEqual(shown(), ["agent waits for an answer itself", "missing", true])
            for (const [state, text] of [["busy", "agent is at work and can still write it"], ["idle", "agent ended its turn without writing it"], ["waiting", "agent waits for an answer itself"], ["ended", "agent ended its turn without writing it"]]) {
                set(5, state)
                await until(() => sessionOfId(ID(5)).job.text === text)
                assert.deepEqual(shown(), [text, "missing", state === "waiting"])
            }
            await giveAnswer(job.id, "missing", { choice: "write", text: "mine" })
            await until(() => got.his)
            set(5, "waiting")
            assert.ok(!job.needs && !job.text.includes("waits"))
        }),
        t.test("no question while the manager still works, or while the turn goes on", async () => {
            const [held, busy] = [await waiting(7, "idle", [{ id: ID(8), name: "manager" }]), await waiting(9, "busy")]
            await wait(11_000)
            assert.deepEqual([held.job.needs, busy.job.needs], [null, null])
            held.set(8, "idle")
            await asked(held.job)
        }),
        t.test("a job whose agent or manager has been deleted meanwhile says so", async () => {
            const { job, set } = await waiting(21, "busy")
            record(ID(21)).transcript = null
            set(21, "ended")
            await until(() => job.step === "failed")
            assert.equal(job.error, "agent isn't there any more.")
            jobKind("tell", goThrough([["telling", "x", job => send(job, job.manager.id, () => "x")]], () => "Done."))
            const telling = await newJob("tell", { session: ID(22), name: "other", manager: { id: ID(23), name: "boss" } })
            await until(() => telling.step === "failed")
            assert.equal(telling.error, "boss isn't there any more.")
            await assert.rejects(endOf(ID(23)), /isn't there any more/)
            await readAgain(ID(23))
        }),
    ])
    setTimeout(process.exit, 500).unref()
})
