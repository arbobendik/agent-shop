// A swap within one folder: its .agent is the successor's own ground, so it stays unless he ticked it.
import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { appendFileSync, chmodSync, readFileSync, rmSync } from "node:fs"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ENVIRONMENT, ID, put, session, there } from "./world.js"

// The service's own watching would keep this process alive.
after(() => void setTimeout(process.exit, 500).unref())
// Instead of systemd: whether something was to be started is written down.
put("bin/systemd-run", `#!/bin/sh\necho x >> ${at("started")}\nexit 1\n`)
chmodSync(at("bin/systemd-run"), 0o755)
put("home/hierarchy.json", "{}")
put("home/settings.json", JSON.stringify({ buttons: true, environment: ENVIRONMENT }))
await import("../server/copy.js")
const { askManagerToConfirm } = await import("../server/copy-texts.js"), { finishJob, jobKind, jobOf, newJob, resumeJobs } = await import("../server/jobs.js"), { startCopy, startSwap } = await import("../server/job-requests.js")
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
    // What will really go stands in the record before anybody confirms, for him in the page, too; what he agreed to stays as it was.
    for (const { id, session, folder, agreed } of [plain, grown]) {
        const { willDelete, willStay, ...job } = JSON.parse(readFileSync(at(`home/jobs/${id}.json`), "utf8")), shown = sessionOfId(session).job
        assert.deepEqual([willDelete.map(({ path }) => path), willStay[0]], [agreed.filter(path => path !== `${folder}/.agent`), { path: `${folder}/.agent`, reason: "Its successor goes on working there." }])
        assert.deepEqual([shown.willDelete, shown.willStay, job.agreed], [willDelete, willStay, agreed])
    }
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
    assert.ok(sessionOfId(job.session).job.willStay.some(({ path }) => path === at("T40/.agent")))
    // The manager would be told of the deletion by a real process.
    const stop = onChange(({ type, job }) => type === "job" && job.step === "telling" && applySettings({ buttons: false }))
    await giveAnswer(job.id, "missing", { choice: "write" })
    await until(() => isGone(job) && !there(`home/jobs/${job.id}.json`))
    assert.ok(has(40, "HANDOVER.md") && has(40, "new.md"))
    stop()
})

test("after a long wait for the manager he sees what goes now, not what went when it began", async () => {
    const manager = { id: ID(49), name: "boss" }, code = { hash: createHash("sha256").update("code").digest("hex"), from: 0, since: Date.now() }
    applySettings({ buttons: true, environment: ENVIRONMENT })
    const silent = await onDisk(90, { manager, confirmed: { ...code, hash: "x" } }), unproven = await onDisk(100, { manager: { id: ID(48), name: "other" }, confirmed: code })
    put(`home/jobs/${unproven.id}/confirmed-code.md`)
    await resumeJobs()
    const jobs = [silent, unproven], late = ({ session }) => at(`claude/session-env/${session}`)
    const isListed = job => sessionOfId(job.session).job.willDelete.some(({ path }) => path === late(job))
    await until(() => jobs.every(({ session }) => sessionOfId(session).job.willDelete))
    assert.deepEqual(jobs.map(asked), [null, null])
    for (const { session } of jobs) put(`claude/session-env/${session}/late`)
    await until(() => asked(silent) === "missing" && asked(unproven) === "confirm")
    assert.deepEqual(jobs.map(isListed), [true, true])
})

test("ticked: what the old session left goes, what the successor made stays", async () => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    const job = await onDisk(50, { takesAgent: true })
    await resumeJobs()
    await until(() => asked(job) === "confirm")
    await giveAnswer(job.id, "confirm", true)
    await until(() => isGone(job))
    assert.ok(!has(50, "HANDOVER.md") && has(50, "new.md"))
})

test("whoever is below the old session is below the new one from the moment in which the swap is over", async () => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    const job = await onDisk(110, { takesAgent: false })
    answers(112, at("T112"))
    put("home/hierarchy.json", JSON.stringify({ parents: { [ID(112)]: ID(110) } }))
    await until(() => sessionOfId(ID(112))?.manager === ID(110))
    let manager
    const stop = onChange(({ type, job: { session, step } = {} }) => type === "job" && session === job.session && step === "done" && (manager = sessionOfId(ID(112)).manager))
    await resumeJobs()
    await until(() => asked(job) === "confirm")
    await giveAnswer(job.id, "confirm", true)
    await until(() => manager)
    stop()
    assert.equal(manager, ID(111))
})

test("ticked, but another swap in the folder is under way, also after a restart: he is asked, and .agent stays", async () => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    const job = await onDisk(120, { takesAgent: true }), other = await onDisk(130, { folder: at("T120"), name: "other" })
    await resumeJobs()
    await until(() => asked(job) === "confirm" && asked(other) === "confirm")
    await giveAnswer(job.id, "confirm", true)
    await until(() => asked(job) === "list")
    const { digest, keep } = sessionOfId(job.session).job.list
    assert.equal(keep.find(({ path }) => path === at("T120/.agent")).reason, "other is being swapped and needs it.")
    await giveAnswer(job.id, "list", { digest })
    await until(() => isGone(job))
    assert.ok(has(120, "HANDOVER.md"))
})

test("into a folder whose .agent is just going the new session starts only when that is over", async () => {
    rmSync(at("started"), { force: true })
    applySettings({ buttons: true, environment: ENVIRONMENT })
    jobKind("test", () => new Promise(() => {}))
    put("T142/.agent/file")
    const taker = Object.assign(await newJob("test", { session: ID(142), name: "taker", folder: at("T142"), agreed: [at("T142/.agent")] }), { kind: "wipe", step: "deleting" })
    // Only here in memory: read anew, it would really delete.
    rmSync(at(`home/jobs/${taker.id}.json`))
    const job = await onDisk(140, { step: "starting", newSession: ID(149), newFolder: at("T142"), prompt: "x" }, "T142")
    await resumeJobs()
    await until(() => sessionOfId(job.session)?.job?.text.startsWith("Waits until taker is deleted"))
    await wait(700)
    assert.equal(there("started"), false)
    await finishJob(taker, "")
    await until(() => there("started"))
})

// Swaps whose .agent goes, and which ask him in their last step because another session has worked in the folder since.
async function asking(number, more = {}) {
    const job = await onDisk(number, { takesAgent: true, step: "deleting", ...more })
    answers(number + 2, at(`T${number}`))
    await until(() => sessionOfId(ID(number + 2))?.model)
    return job
}

test("a swap that asks him in its last step keeps no other one of the same manager waiting", async context => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    rmSync(at("started"), { force: true })
    const manager = { id: ID(159), name: "boss" }, one = await asking(150, { manager })
    const two = await onDisk(160, { manager, step: "starting", newSession: ID(169), newFolder: at("T150"), prompt: "x" }, "T150")
    await resumeJobs()
    await until(() => asked(one) === "list" && there("started"))
    await until(() => sessionOfId(two.session).job.step === "failed")
    // The end of the other one changes the list once more, and then he is asked once more.
    let answers = 0
    for (; !isGone(one) && answers < 3; answers++) {
        const { digest } = sessionOfId(one.session).job.list
        await giveAnswer(one.id, "list", { digest, sharedAgentFolder: true })
        await until(() => isGone(one) || sessionOfId(one.session).job?.needs === "list" && sessionOfId(one.session).job.list.digest !== digest)
    }
    context.diagnostic(`answers: ${answers}`)
    assert.ok(isGone(one))
})

test("his answer and a click on another session of the folder at the same moment: never accepted and lost", async context => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    jobKind("copy", () => new Promise(() => {}))
    const seen = { kept: 0, refused: 0, late: 0 }
    const round = async (number, job) => {
        const other = ID(number + 2), { digest } = sessionOfId(job.session).job.list
        let isLate, status
        await Promise.all([
            wait(Math.random() * 30).then(() => giveAnswer(job.id, "list", { digest, sharedAgentFolder: true })),
            wait(Math.random() * 120).then(() => {
                isLate = !has(number, "HANDOVER.md")
                return startCopy(null, { writeHead: code => { status = code }, end() {} }, [null, other], {}).then(() => {}, error => { status = error.status })
            }),
        ])
        await until(() => isGone(job) || asked(job) || sessionOfId(job.session).job?.step === "failed")
        const whole = has(number, "HANDOVER.md")
        assert.ok(status !== 200 || whole || isLate, `${number}: ${status}`)
        seen[status !== 200 ? "refused" : whole ? "kept" : "late"]++
        for (const id of [other, job.session]) if (jobOf(id)) await finishJob(jobOf(id), "")
    }
    for (let first = 200; first < 500; first += 60) {
        const numbers = Array.from({ length: 6 }, (_, index) => first + 10 * index), jobs = await Promise.all(numbers.map(number => asking(number)))
        await resumeJobs()
        await until(() => jobs.every(job => asked(job) === "list"))
        for (const [index, number] of numbers.entries()) await round(number, jobs[index])
    }
    context.diagnostic(JSON.stringify(seen))
    assert.ok(seen.kept + seen.refused, JSON.stringify(seen))
})

test("another folder, not ticked: he is asked before the old .agent goes", async () => {
    const job = await onDisk(60, { takesAgent: false, agreed: [file(60)], seen: [file(60)] }, "T61")
    await resumeJobs()
    await until(() => asked(job) === "confirm")
    assert.match(sessionOfId(job.session).job.willStay.find(({ path }) => path === at("T60/.agent")).reason, /only if the owner says so/)
    await giveAnswer(job.id, "confirm", true)
    await until(() => asked(job) === "list")
    assert.ok(has(60, "HANDOVER.md") && !isGone(job))
    await giveAnswer(job.id, "list", { digest: sessionOfId(job.session).job.list.digest })
    await until(() => isGone(job))
    assert.ok(!there("T60/.agent"))
})

test("another folder, not ticked, and he says no again: .agent stays", async () => {
    const job = await onDisk(80, { takesAgent: false, agreed: [file(80)], seen: [file(80)] }, "T81")
    await resumeJobs()
    await until(() => asked(job) === "confirm")
    assert.equal(sessionOfId(job.session).job.takesAgent, false)
    await giveAnswer(job.id, "confirm", true)
    await until(() => asked(job) === "list")
    await giveAnswer(job.id, "list", { digest: sessionOfId(job.session).job.list.digest, sharedAgentFolder: false })
    await until(() => isGone(job))
    assert.ok(has(80, "HANDOVER.md"))
})

test("the click carries the choice, and without one .agent stays", async () => {
    answers(70, at("T70"))
    put("T70/.agent/HANDOVER.md")
    await until(() => sessionOfId(ID(70))?.model)
    // Switched off, so the job is written down and stops before its first step.
    applySettings({ buttons: false })
    const { digest } = await wipeList(ID(70))
    for (const [body, takes] of [[{}, false], [{ sharedAgentFolder: false }, false], [{ sharedAgentFolder: "yes" }, false], [{ sharedAgentFolder: true }, true]]) {
        let id
        await startSwap(null, { writeHead() {}, end: text => ({ job: id } = JSON.parse(text)) }, [null, ID(70)], { digest, ...body })
        const job = JSON.parse(readFileSync(at(`home/jobs/${id}.json`), "utf8"))
        assert.deepEqual([job.takesAgent, ...["agreed", "seen"].map(key => job[key].includes(at("T70/.agent")))], [takes, takes, takes])
        await until(() => sessionOfId(ID(70)).job.step === "failed")
    }
})

test("the manager reads which of the folder stays", () => {
    const folder = at("T10"), agent = `${folder}/.agent`, job = { id: "J", kind: "swap", session: ID(10), name: "old", folder, newFolder: folder, newSession: ID(11), newTranscript: "x", willDelete: [{ path: agent }, { path: "/log" }] }
    const said = more => askManagerToConfirm({ ...job, ...more }, null, "/p")
    assert.match(said({}), /Nothing in its folder is deleted: .*\.agent"? stays whole, because the new session goes on working there\. Exactly what goes \(2 entries\) and what stays stands in .*home\/jobs\/J\.json under willDelete and willStay;/)
    assert.match(said({ takesAgent: true }), /\.agent"? is deleted, too, as the owner chose; what was made or changed there since the new session's start stays\./)
    assert.match(said({ newFolder: at("T61") }), /\.agent"? is deleted, too, as the owner chose\. Everything else/)
    assert.match(said({ newFolder: at("T61"), willDelete: [] }), /without a further question to the owner/)
})
