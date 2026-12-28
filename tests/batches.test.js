import assert from "node:assert/strict"
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { after, beforeEach, test } from "node:test"
import { at, ID, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
put("home/locks/gate")
const { newTranscript, readOn } = await import("../server/transcript.js"), { allowed, applySettings, everything, onChange, record, setHierarchy } = await import("../server/sessions.js")
const { closeBatch, callOffBatch, readBatches, resumeBatches, startBatch, wasStarted } = await import("../server/batches.js"), { sendLists } = await import("../server/batch-lists.js"), { answerJob } = await import("../server/job-requests.js")
const { callOff, jobOf, resumeJobs } = await import("../server/jobs.js"), { noticeMessage, wakeInChat } = await import("../server/messages.js")

// Everybody who is told something wakes "in its chat": what was sent to whom.
const sent = [], ended = []
let atEnd = () => {}
wakeInChat(async ({ session, text }) => {
    sent.push([session, text])
    setImmediate(noticeMessage, session, { type: "user", message: { content: text } })
    return { reason: null }
})
onChange(({ type, job }) => {
    assert.ok(everything().sessions.filter(({ job }) => job?.step === "deleting").length <= 1, "one after the other")
    if (type !== "job" || job.step !== "done" || !job.text.includes(" is deleted: ")) return
    ended.push(job.session)
    // Its transcript is gone, which the service notices by itself.
    record(job.session).transcript = null
    atEnd()
})
after(() => setTimeout(process.exit, 500).unref())
let number = 0
// Ended sessions that worked in these folders: their ids.
async function made(folders) {
    const ids = []
    for (const folder of folders) {
        const id = ID(++number)
        session(number, at(folder))
        put(`${folder}/.agent/file`)
        const entry = more => `${JSON.stringify({ sessionId: id, cwd: at(folder), timestamp: new Date().toISOString(), ...more })}\n`
        appendFileSync(at(`claude/projects/p/${id}.jsonl`), entry({ type: "user", permissionMode: "default", message: { role: "user", content: "x" } })
            + entry({ type: "assistant", effort: "low", message: { model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "y" }] } }))
        await readOn(record(id).transcript = newTranscript(at(`claude/projects/p/${id}.jsonl`)), () => {})
        ids.push(id)
    }
    return ids
}
const below = pairs => setHierarchy({ parents: new Map(pairs), managers: new Map(), teamOf: new Map(), unread: [] })
async function ask(handler, match, body) {
    let answer
    await handler(null, { writeHead: status => { answer = { status } }, end: text => Object.assign(answer, JSON.parse(text)) }, [null, ...match], body)
    return answer
}
const lists = async ids => (await ask(sendLists, [], { kind: "wipe", ids })).sessions
const clicked = list => ({ id: list.id, digest: list.digest, ...list.formerSessions.length && { sharedAgentFolder: true } })
const start = async all => (await ask(startBatch, [], { kind: "wipe", sessions: all.map(clicked) })).batch
const shown = id => everything().batches.find(batch => batch.id === id)
const until = async test => { while (!test()) await wait(5) }
const over = async id => {
    await until(() => shown(id).isOver)
    return shown(id).text
}
const agentOf = list => list.delete.find(({ kind }) => kind === "agent")
const refused = (status, words) => error => error.status === status && words.test(error.message)
const nothingRuns = ids => assert.ok(ids.every(id => !jobOf(id)) && (!there("home/jobs") || !readdirSync(at("home/jobs")).length))
beforeEach(() => {
    applySettings({ buttons: true })
    below([])
    sent.length = ended.length = 0
    atEnd = () => {}
})

test("people go before their manager, who isn't told, and the .agent of all goes with the last one", async () => {
    const [manager, one, two] = await made(["A", "A", "A"])
    below([[one, manager], [two, one]])
    const all = await lists([manager, one, two])
    assert.deepEqual(all.map(({ id }) => id), [two, one, manager])
    assert.deepEqual(all.map(list => Boolean(agentOf(list))), [false, false, true])
    assert.deepEqual(agentOf(all[2]).withOthers.map(({ id }) => id), [two, one])
    assert.match(all[0].keep.find(({ path }) => path === at("A/.agent")).reason, /is selected, too, and needs it until it is deleted itself/)
    assert.equal(await over(await start(all)), "3 deleted.")
    assert.deepEqual([ended, sent, there("A/.agent")], [[two, one, manager], [], false])
})

test("whoever works inside of another one's .agent goes first", async () => {
    const [outer, inner] = await made(["B", "B/.agent/tree"])
    assert.deepEqual((await lists([outer, inner])).map(({ id }) => id), [inner, outer])
})

test("the .agent stays when somebody who isn't selected needs it, and he is asked about ended ones as today", async () => {
    const [one, two, other] = await made(["C", "C", "C"]), all = await lists([one, two])
    assert.deepEqual([all[0].formerSessions, all[1].formerSessions.map(({ id }) => id)], [[], [other]])
    await assert.rejects(ask(startBatch, [], { kind: "wipe", sessions: [{ id: one, digest: "x" }] }), refused(400, /digest/))
    assert.equal(await over((await ask(startBatch, [], { kind: "wipe", sessions: all.map(({ id, digest }) => ({ id, digest, sharedAgentFolder: false })) })).batch), "2 deleted.")
    assert.ok(there("C/.agent/file") && there(`claude/projects/p/${other}.jsonl`))
})

test("a wrong request starts nothing", async () => {
    const ids = await made(["D1", "D2"]), all = (await lists(ids)).map(clicked), send = (sessions, kind = "wipe") => ask(startBatch, [], { kind, sessions })
    await assert.rejects(send([all[0], all[0]]), refused(400, /twice/))
    await assert.rejects(send([all[0], { ...all[1], digest: [all[1].digest] }]), refused(400, /digest/))
    await assert.rejects(send([all[0], { ...all[1], sharedAgentFolder: "yes" }]), refused(400, /digest/))
    await assert.rejects(send([all[0], { ...all[1], id: ID(999) }]), refused(404, /Nothing was started/))
    for (const sessions of [undefined, [], [null], [{ ...all[0], id: "../x" }]]) await assert.rejects(send(sessions), refused(400, /by its id/))
    await assert.rejects(send(all, "toString"), refused(400, /can't be done/))
    nothingRuns(ids)
    assert.ok(ids.every(id => there(`claude/projects/p/${id}.jsonl`)))
})

test("a double click and a second window start nothing more", async () => {
    const ids = await made(["E1", "E2", "E3"]), all = await lists(ids), results = await Promise.allSettled([start(all.slice(0, 2)), start(all.slice(1)), start(all)])
    assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected", "rejected"])
    assert.ok(refused(409, /Nothing was started: a wipe of/)(results[1].reason))
    assert.equal(await over(results[0].value), "2 deleted.")
    assert.ok(there(`claude/projects/p/${ids[2]}.jsonl`))
})
