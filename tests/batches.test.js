import assert from "node:assert/strict"
import { once } from "node:events"
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { after, beforeEach, test } from "node:test"
import { at, ID, living, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
put("home/locks/gate")
const { newTranscript, readOn } = await import("../server/transcript.js"), { allowed, applySettings, everything, onChange, record, sessionOfId, setHierarchy } = await import("../server/sessions.js")
const { readBatches, resumeBatches, wasStarted } = await import("../server/batches.js"), { callOffBatch, closeBatch, sendLists, startBatch } = await import("../server/joint-batches.js"), { answerJob } = await import("../server/job-requests.js")
const { callOff, jobOf, resumeJobs } = await import("../server/jobs.js"), { noticeMessage, wakeInChat } = await import("../server/messages.js")

// Everybody who is told something wakes "in its chat": what was sent to whom.
const sent = [], ended = []
let atEnd = () => {}, atWaking = () => {}
wakeInChat(async ({ session, text }) => {
    sent.push([session, text])
    await atWaking(session)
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
const lists = async (ids, kind = "wipe") => (await ask(sendLists, [], { kind, ids })).sessions
const clicked = list => ({ id: list.id, digest: list.digest, ...list.formerSessions.length && { sharedAgentFolder: true } })
const start = async all => (await ask(startBatch, [], { kind: "wipe", sessions: all.map(clicked) })).batch
const shown = id => everything().batches.find(batch => batch.id === id)
const until = async test => { while (!test()) await wait(5) }
const over = async id => {
    await until(() => shown(id).isOver)
    return shown(id).text
}
// Whether the page knows of the question. The job itself has it a moment earlier, before it is saved, and takes no answer yet.
const asks = id => sessionOfId(id)?.job?.needs === "list"
const agentOf = list => list.delete.find(({ kind }) => kind === "agent")
const refused = (status, words) => error => error.status === status && words.test(error.message)
const nothingRuns = ids => assert.ok(ids.every(id => !jobOf(id)) && (!there("home/jobs") || !readdirSync(at("home/jobs")).length))
beforeEach(() => {
    applySettings({ buttons: true })
    below([])
    sent.length = ended.length = 0
    atEnd = atWaking = () => {}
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

test("one whose list has changed asks at its box, the others go on, and its answer lets it go", async () => {
    const [one, two, three] = await made(["F1", "F2", "F3"]), all = await lists([one, two, three])
    put(`claude/file-history/${two}/x`)
    const id = await start(all)
    await until(() => asks(two) && ended.length === 2)
    assert.deepEqual([ended, shown(id).members.map(({ state }) => state), shown(id).isOver], [[one, three], ["done", "asks", "done"], false])
    const { id: job, list } = jobOf(two)
    assert.ok(there(`claude/projects/p/${two}.jsonl`) && list.delete.some(({ path }) => path === at("claude/file-history", two)))
    await assert.rejects(ask(answerJob, [job, "list"], { digest: all[1].digest }), refused(409, /isn't the list/))
    await ask(answerJob, [job, "list"], { digest: list.digest })
    assert.equal(await over(id), "3 deleted.")
})

test("an answer counts from the moment in which the page hears of the question", async () => {
    const ids = await made(["X1", "X2", "X3", "X4", "X5"]), all = await lists(ids), answered = []
    for (const id of ids) put(`claude/file-history/${id}/x`)
    const stop = onChange(({ type, job }) => type === "job" && job.needs === "list" && setImmediate(() => answered.push(ask(answerJob, [job.id, "list"], { digest: job.list.digest }))))
    assert.equal(await over(await start(all)), "5 deleted.")
    stop()
    assert.deepEqual((await Promise.all(answered)).map(({ status }) => status), [200, 200, 200, 200, 200])
})

test("one that fails is named at the end, the others go on, and calling off takes what hasn't begun", async () => {
    const [one, two, three, four] = await made(["G1", "G2", "G3", "G4"]), all = await lists([one, two, three, four])
    record(two).transcript = null // it is gone meanwhile
    const id = await start(all.filter(({ id }) => id !== two).toSpliced(1, 0, all[1])).catch(error => error)
    assert.ok(refused(404, /isn't known any more/)(id))
    const [failing, off, last] = [one, three, four], rest = all.filter(({ id }) => id !== two), batch = await start(rest)
    record(failing).transcript = null
    await ask(callOff, [jobOf(off).id])
    assert.equal(await over(batch), `1 deleted, 1 called off, 1 not: ${rest[0].name}, because: This session isn't there any more.`)
    assert.deepEqual([ended, there(`claude/projects/p/${off}.jsonl`)], [[last], true])
    await ask(closeBatch, [batch])
    assert.deepEqual([shown(batch), there(`home/batches/${batch}.json`)], [undefined, false])
    await assert.rejects(ask(closeBatch, [batch]), refused(404, /over/))
})

test("when the one before is called off, the .agent both use stays, and the last one asks", async () => {
    const [one, two] = await made(["L", "L"]), all = await lists([one, two])
    assert.deepEqual(all.map(list => Boolean(agentOf(list))), [false, true])
    const batch = await start(all)
    await ask(callOff, [jobOf(one).id])
    await until(() => asks(two))
    assert.deepEqual(jobOf(two).list.formerSessions.map(({ id }) => id), [one])
    await ask(answerJob, [jobOf(two).id, "list"], { digest: jobOf(two).list.digest, sharedAgentFolder: false })
    assert.equal(await over(batch), "1 deleted, 1 called off.")
    assert.ok(there("L/.agent/file"))
})

test("calling all off, and buttons off, leave what hasn't begun, also when it is on again at once", async () => {
    const ids = await made(["H1", "H2", "H3"]), first = await start(await lists(ids))
    await assert.rejects(ask(closeBatch, [first]), refused(409, /isn't over/))
    await ask(callOffBatch, [first])
    assert.equal(await over(first), "0 deleted, 3 called off.")
    const second = await start(await lists(ids))
    applySettings({ buttons: false })
    applySettings({ buttons: true })
    assert.match(await over(second), /^0 deleted, 3 not: .*Nothing goes on by itself\./)
    assert.ok(ids.every(id => there(`claude/projects/p/${id}.jsonl`)))
})

test("two of the same name are told apart in the outcome", async () => {
    const ids = await made(["U", "U", "V"]), batch = await start(await lists(ids))
    applySettings({ buttons: false })
    const text = await over(batch)
    assert.ok(ids.slice(0, 2).every(id => text.includes(`U (${id.slice(0, 8)}), because: `)) && text.includes(" V, because: "), text)
})

test("each manager hears once of all its people, by name, id and folder, and not while buttons is off", async () => {
    const [manager, one, two, other, three] = await made(["I0", "I1", "I2", "I3", "I4"])
    below([[one, manager], [two, manager], [three, other]])
    const all = await lists([one, two, three]), text = await over(await start(all))
    assert.deepEqual(sent.map(([id]) => id).sort(), [manager, other].sort())
    const [, words] = sent.find(([id]) => id === manager)
    for (const list of all.slice(0, 2)) assert.ok([list.name, list.id, list.folder].every(part => words.includes(part)))
    assert.ok(!words.includes(three) && text.startsWith("3 deleted. ") && text.split(" is told.").length === 3)

    const [four, five] = await made(["I5", "I6"])
    below([[four, manager], [five, manager]])
    sent.length = 0
    atEnd = () => applySettings({ buttons: false })
    const batch = await start(await lists([four, five]))
    assert.match(await over(batch), /^1 deleted, 1 not: I6, because: .* I0 is told when "buttons" is switched on again\.$/)
    assert.deepEqual(sent, [])
    // Read by him: the notice is still owed.
    await ask(closeBatch, [batch])
    applySettings({ buttons: true })
    await until(() => sent.length === 1 && !there(`home/batches/${batch}.json`))
    assert.ok(sent[0][1].includes(four))
})

test("a manager that asks him itself, still to be deleted, hears nothing yet, and nothing once it is gone", async () => {
    const [manager, one] = await made(["J0", "J1"])
    below([[one, manager]])
    const all = await lists([manager, one])
    put(`claude/file-history/${manager}/x`)
    const batch = await start(all)
    await until(() => asks(manager) && ended.length === 1)
    await wait(50)
    assert.deepEqual(sent, [])
    await ask(callOffBatch, [batch])
    assert.match(await over(batch), /^1 deleted, 1 called off\. .* is told\.$/)
    assert.deepEqual(sent.map(([id]) => id), [manager])
})

test("a manager that waits for its deletion by another click isn't told, unless that is called off", async () => {
    const [manager, one, slow, other, two] = await made(["N0", "N1", "N2", "N3", "N4"])
    below([[one, manager], [two, other]])
    for (let file = 0; file < 3000; file++) put(`N2/.agent/${file}`)
    const all = await lists([slow, manager]), people = await lists([one, two]), wait = await start(all.slice(0, 1)), first = await start(people), second = await start([all[1], ...await lists([other])])
    assert.match(await over(first), /^2 deleted\. N0 is told if it isn't deleted itself\. N3 is told if it isn't deleted itself\.$/)
    await ask(callOff, [jobOf(other).id])
    assert.equal(await over(second), "1 deleted, 1 called off.")
    await until(() => shown(first).text === "2 deleted. N3 is told.")
    assert.deepEqual([sent.map(([id]) => id), await over(wait)], [[other], "1 deleted."])
})

test("a manager woken by our own notice since he saw its list goes without a question, one that he opened himself asks", async () => {
    const [manager, one, opened, two] = await made(["P0", "P1", "P2", "P3"]), processes = new Map(), wake = async id => processes.set(id, await living(Number(id.slice(0, 8)), at(id === manager ? "P0" : "P2")))
    below([[one, manager], [two, opened]])
    const all = await lists([manager, opened]), people = await lists([one, two])
    atWaking = async id => {
        put(`claude/file-history/${id}/x`)
        if (id === manager) await wake(id)
    }
    await over(await start(people))
    await wake(opened)
    const batch = await start(all)
    await until(() => shown(batch).members[1].state === "asks")
    assert.equal(shown(batch).members[0].state, "done")
    assert.ok(processes.get(manager).killed || processes.get(manager).signalCode === "SIGTERM")
    assert.equal(processes.get(opened).signalCode, null)
    await ask(callOffBatch, [batch])
    assert.equal(await over(batch), "1 deleted, 1 called off.")
})

test("buttons off and on again at once stops the first one, too, while its list is being made", async () => {
    for (let round = 0; round < 6; round++) {
        const batch = await start(await lists(await made([`S${round}`, `T${round}`])))
        await wait(round / 2)
        applySettings({ buttons: false })
        applySettings({ buttons: true })
        const text = await over(batch)
        assert.ok(/^0 deleted, 2 not: /.test(text) || ended.length === 1 && /^1 deleted, 1 not: /.test(text), text)
        ended.length = 0
    }
})

test("the lists of a swap: a shared .agent stays for whoever comes in the place of each, and a changed list asks", async () => {
    const [manager, one, two] = await made(["M", "M", "M2"])
    below([[one, manager]])
    const all = await lists([manager, one, two], "swap"), send = (sessions, kind = "swap") => ask(startBatch, [], { kind, sessions })
    assert.deepEqual([all.map(({ id }) => id), all.map(list => Boolean(agentOf(list)))], [[one, manager, two], [false, false, true]])
    for (const list of all.slice(0, 2)) assert.match(list.keep.find(({ path }) => path === at("M/.agent")).reason, /is selected, too, and somebody goes on working there in its place/)
    await assert.rejects(lists([one], "copy"), refused(400, /no list/))
    await assert.rejects(send([{ id: one }]), refused(400, /digest/))
    put(`claude/file-history/${two}/x`)
    let process
    atWaking = async id => {
        if (id !== manager || process) return
        put(`claude/file-history/${manager}/x`)
        process = await living(Number(id.slice(0, 8)), at("M"))
    }
    const { batch } = await send(all.map(({ id, digest }) => ({ id, digest })))
    await until(() => asks(two))
    // Its person's swap wakes the manager, which gives it a process and more records: that isn't asked about.
    await until(() => jobOf(one)?.step === "writing")
    process.kill()
    await once(process, "exit")
    await ask(callOff, [jobOf(one).id])
    await until(() => jobOf(manager)?.step !== "queued" || jobOf(manager).needs)
    assert.equal(jobOf(manager).needs ?? null, null)
    const { takesAgent, agreed, kept } = jobOf(manager)
    assert.deepEqual([takesAgent, agreed.includes(at("claude/file-history", manager)), kept.includes(at("M/.agent"))], [false, true, true])
    await ask(callOffBatch, [batch])
    assert.equal(await over(batch), "0 swapped, 3 called off.")
    assert.ok([manager, one, two].every(id => there(`claude/projects/p/${id}.jsonl`)))
})

test("after a restart the line goes on in its order, a click that wasn't through counts for nothing, a notice isn't sent twice", async () => {
    const [manager, one, two, three] = await made(["K0", "K1", "K2", "K3"]), id = "11111111-1111-4111-8111-111111111111"
    below([[one, manager]])
    const all = await lists([one, two]), other = "22222222-2222-4222-8222-222222222222", job = (list, place, batch) => ({
        id: `3333333${place}-1111-4111-8111-111111111111`, kind: "wipe", batch, batchAt: 1, place, among: { later: [] }, session: list.id, name: list.name, folder: list.folder, digest: list.digest, step: "queued", text: "", since: 1,
    })
    const [lost] = await lists([three])
    mkdirSync(at("home/batches"), { recursive: true })
    put(`home/batches/${id}.json`, JSON.stringify({ id, kind: "wipe", at: 1, text: null, told: ["The old one may not have heard of it."], owed: [], members: all.map(({ id, name }) => ({ id, name, state: null, text: "" })) }))
    // Of an older try that failed, whose file the click was about to remove.
    put("home/jobs/99999999-1111-4111-8111-111111111111.json", JSON.stringify({ ...job(all[0], 9, null), id: "99999999-1111-4111-8111-111111111111", step: "failed", error: "old" }))
    for (const file of [job(all[1], 1, id), job(all[0], 0, id), job(lost, 2, other)]) put(`home/jobs/${file.id}.json`, JSON.stringify(file))
    await readBatches()
    await resumeJobs(wasStarted)
    await resumeBatches()
    assert.match(await over(id), /^2 deleted\. The old one may not have heard of it\. .* is told\.$/)
    assert.deepEqual([ended, sent.length, there(`claude/projects/p/${three}.jsonl`), jobOf(three)], [[one, two], 1, true, null])
    assert.ok(JSON.parse(readFileSync(at(`home/batches/${id}.json`), "utf8")).text.startsWith("2 deleted."))
    assert.ok(allowed.buttons)
})
