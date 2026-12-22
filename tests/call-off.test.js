import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { test } from "node:test"
import { at, ID } from "./world.js"

const { callOff, jobKind, newJob, resumeJobs, saveJob, stopIfCalledOff } = await import("../server/jobs.js"), { goThrough } = await import("../server/job-steps.js")
const { applySettings, everything, onChange } = await import("../server/sessions.js"), { waitForAnswer } = await import("../server/waiting.js")
applySettings({ buttons: true })
const told = []
onChange(({ type, job }) => type === "job" && told.push(job))
assert.ok(everything())
const until = async test => { while (!test()) await wait(5) }
const outcome = async () => {
    await until(() => ["done", "failed"].includes(told.at(-1)?.step))
    return told.at(-1).error ?? told.at(-1).text
}
async function cancel(id) {
    let status = 0
    await callOff(null, { writeHead: code => { status = code }, end() {} }, [null, id])
    return status
}
const files = () => readdirSync(at("home/jobs"))

test("called off while a step works that nobody can interrupt: it ends before the next one", async () => {
    let go, deleted = false
    jobKind("working", goThrough([["sending", "x", () => new Promise(resolve => { go = resolve })], ["deleting", "y", () => { deleted = true }]], () => "Done."))
    const job = await newJob("working", { session: ID(1), name: "a" })
    await until(() => go)
    assert.equal(await cancel(job.id), 200)
    assert.equal(JSON.parse(readFileSync(at(`home/jobs/${job.id}.json`), "utf8")).calledOff, true)
    go()
    assert.equal(await outcome(), "Called off. Nothing is deleted.")
    assert.ok(!deleted && !files().length)
})

test("called off while it waits for him, and a failure after calling off isn't one", async () => {
    told.length = 0
    jobKind("asking", goThrough([["asking", "x", job => waitForAnswer(job, "confirm")]], () => "Done."))
    const asking = await newJob("asking", { session: ID(2), name: "b" })
    await wait(20)
    await cancel(asking.id)
    assert.equal(await outcome(), "Called off. Nothing is deleted.")
    told.length = 0
    jobKind("failing", goThrough([["sending", "x", async job => { while (!job.calledOff) await wait(5); throw new Error("broken") }]], () => "Done."))
    await cancel((await newJob("failing", { session: ID(2), name: "b" })).id)
    assert.equal(await outcome(), "Called off. Nothing is deleted.")
})

test("too late once the deletion has begun, never too late one moment before", async () => {
    told.length = 0
    let look
    jobKind("deletes", goThrough([["deleting", "x", async job => {
        await new Promise(resolve => { look = resolve })
        stopIfCalledOff(job)
        await saveJob(job, { deleting: true })
        await new Promise(resolve => { look = resolve })
    }]], () => "Deleted."))
    const first = await newJob("deletes", { session: ID(3), name: "c" })
    await until(() => look)
    await cancel(first.id)
    look()
    assert.equal(await outcome(), "Called off. Nothing is deleted.")
    told.length = 0
    look = null
    const second = await newJob("deletes", { session: ID(3), name: "c" })
    await until(() => look)
    look()
    await until(() => second.deleting)
    await assert.rejects(cancel(second.id), { status: 409, message: /deletion has begun/ })
    await wait(20)
    look()
    assert.equal(await outcome(), "Deleted.")
    await assert.rejects(cancel(second.id), { status: 404 })
})

test("remembered over a restart, and many saves at once leave a whole file", async () => {
    told.length = 0
    jobKind("restart", goThrough([["sending", "x", () => new Promise(() => {})], ["next", "y", () => { throw new Error("must not run") }]], () => "Done."))
    const job = await newJob("restart", { session: ID(4), name: "d" })
    await wait(20)
    await Promise.all([...Array(20).keys()].map(number => saveJob(job, { number })).concat(cancel(job.id)))
    await resumeJobs()
    assert.equal(await outcome(), "Called off. Nothing is deleted.")
    assert.deepEqual(files(), [])
})
