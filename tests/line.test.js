// Copies and swaps of one click with steps made up here: who goes when.
import assert from "node:assert/strict"
import { setTimeout as wait } from "node:timers/promises"
import { after, beforeEach, test } from "node:test"
import { at, ID, session } from "./world.js"

const { applySettings, onChange, record, setHierarchy } = await import("../server/sessions.js"), { newTranscript, readOn } = await import("../server/transcript.js")
const { callOffJob, jobKind, jobOf, newJob, newJobs, saveJob } = await import("../server/jobs.js"), { ask, goThrough } = await import("../server/job-steps.js"), { giveAnswer } = await import("../server/waiting.js")
after(() => setTimeout(process.exit, 500).unref())

const ends = new Map(), over = new Map() // session: what ends its step; how its job ended
const ending = async ({ session }) => {
    const answer = await new Promise(resolve => ends.set(session, resolve))
    ends.delete(session)
    return answer
}
const steps = [
    ["working", "Works", async job => {
        const isAsking = await ending(job)
        if (isAsking) await ask(job, "confirm", {})
    }],
    ["ending", "Ends", ending],
]
const begin = job => saveJob(job, { manager: people.has(job.session) ? { id: people.get(job.session), name: "m" } : null })
for (const kind of ["copy", "swap", "move"]) jobKind(kind, goThrough(steps, () => "Done.", begin))
onChange(({ type, job }) => type === "job" && ["done", "failed"].includes(job.step) && over.set(job.session, job.error ?? job.text))

let people, number = 0, batchAt = 0
const made = async count => {
    const ids = []
    for (; ids.length < count; ids.push(ID(number))) {
        session(++number, at("W"))
        await readOn(record(ID(number)).transcript = newTranscript(at(`claude/projects/p/${ID(number)}.jsonl`)), () => {})
    }
    return ids
}
const below = pairs => {
    people = new Map(pairs)
    setHierarchy({ parents: people, managers: new Map(), teamOf: new Map(), unread: [] })
}
const start = (ids, kind = "swap") => {
    batchAt++
    return newJobs(kind, ids.map((session, place) => ({ batch: "b", batchAt, place, session, name: "x", step: "queued" })))
}
const until = async test => { while (!test()) await wait(5) }
// Who is at work, when nothing changes any more.
const atWork = async () => {
    await wait(60)
    return [...ends.keys()].sort()
}
const end = async (id, isAsking = false) => {
    await until(() => ends.has(id))
    ends.get(id)(isAsking)
}
const finish = async id => {
    await end(id)
    await until(() => jobOf(id)?.step === "ending")
    await end(id)
    await until(() => over.has(id))
}
beforeEach(() => {
    applySettings({ buttons: true })
    below([])
})

test("two at a time over all batches, and one that he started at its box alone goes at once and counts", async () => {
    const [one, two, three, four, alone] = await made(5)
    await start([one, two, three])
    await start([four], "copy")
    assert.deepEqual(await atWork(), [one, two])
    await newJob("copy", { session: alone, name: "x" })
    assert.deepEqual(await atWork(), [one, two, alone].sort())
    await finish(one)
    assert.deepEqual(await atWork(), [two, alone].sort())
    await finish(alone)
    assert.deepEqual(await atWork(), [two, three])
    for (const id of [two, three, four]) await finish(id)
})

test("those started at their boxes alone go at once, but one after the other where they need the same manager", async () => {
    const [manager, one, two, three, four, five] = await made(6), alone = session => newJob("swap", { session, name: "x", step: "queued", batchAt: ++batchAt })
    below([[one, manager], [two, manager]])
    const jobs = new Map()
    for (const id of [one, two, manager, three, four, five]) jobs.set(id, await alone(id))
    assert.deepEqual(await atWork(), [one, three, four, five].sort())
    for (const id of [two, manager]) assert.deepEqual([jobs.get(id).step, jobs.get(id).text], ["queued", "Waits until one of the others is through"])
    await finish(one)
    assert.deepEqual(await atWork(), [two, three, four, five].sort())
    await callOffJob(jobs.get(manager))
    await until(() => over.has(manager))
    assert.equal(over.get(manager), "Called off. Nothing is deleted.")
    for (const id of [two, three, four, five]) await finish(id)
})

test("one that asks him makes room, and goes on after his answer when there is room again", async () => {
    const [one, two, three] = await made(3), [job] = await start([one, two, three])
    await end(one, true)
    assert.deepEqual(await atWork(), [two, three])
    await giveAnswer(job.id, "confirm", true)
    assert.deepEqual(await atWork(), [two, three])
    assert.deepEqual([job.text, job.needs], ["Waits until one of the others is through", null])
    await finish(two)
    assert.deepEqual([await atWork(), job.step], [[one, three].sort(), "ending"])
    await end(one)
    await finish(three)
})

test("nobody is asked by two at once, and a manager goes after all its people, also while one of them asks him", async () => {
    const [manager, one, two, other] = await made(4)
    below([[one, manager], [two, manager]])
    const [first] = await start([one, two, manager, other])
    assert.deepEqual(await atWork(), [one, other].sort())
    await end(one, true)
    assert.deepEqual(await atWork(), [two, other].sort())
    await finish(two)
    assert.deepEqual(await atWork(), [other])
    await giveAnswer(first.id, "confirm", true)
    await end(one)
    await until(() => over.has(one))
    assert.deepEqual(await atWork(), [manager, other].sort())
    for (const id of [manager, other]) await finish(id)
})

test("a session waits until its manager's swap is over, whose place somebody else then has", async () => {
    const [manager, one, next] = await made(3)
    below([[one, manager]])
    await start([manager])
    const [job] = await start([one], "copy")
    assert.deepEqual(await atWork(), [manager])
    below([[one, next]])
    await finish(manager)
    assert.deepEqual([await atWork(), job.manager.id], [[one], next])
    await finish(one)
})

test("called off or buttons off, one that waits ends, whether it has begun or not", async () => {
    const [one, two, three, four, five] = await made(5), [asking] = await start([one, two, three, four, five])
    await end(one, true)
    await atWork()
    await giveAnswer(asking.id, "confirm", true)
    await atWork()
    await callOffJob(asking)
    await callOffJob(jobOf(four))
    await until(() => over.has(one) && over.has(four))
    assert.deepEqual([over.get(one), over.get(four)], ["Called off. Nothing is deleted.", "Called off. Nothing is deleted."])
    applySettings({ buttons: false })
    applySettings({ buttons: true })
    await until(() => over.has(five))
    assert.match(over.get(five), /^Not begun, because "buttons" was switched off/)
    for (const id of [two, three]) await finish(id)
})

test("one move at a time, also of those he started alone, and none of a session that a copy or swap needs, or the other way round", async () => {
    const [manager, worker, other, last] = await made(4)
    below([[worker, manager]])
    await newJob("swap", { session: worker, name: "x", step: "queued", batchAt: ++batchAt })
    for (const session of [manager, other, last]) await newJob("move", { session, name: "x", step: "queued", batchAt: ++batchAt })
    assert.deepEqual(await atWork(), [worker, other].sort())
    await finish(other)
    assert.deepEqual(await atWork(), [worker, last].sort())
    await finish(worker)
    assert.deepEqual(await atWork(), [last])
    await finish(last)
    await newJob("swap", { session: last, name: "x", step: "queued", batchAt: ++batchAt })
    assert.deepEqual(await atWork(), [manager, last].sort())
    await Promise.all([manager, last].map(finish))
})
