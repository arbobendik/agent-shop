// The manager's own work is known by its transcript, and Claude Code can write that much later than the file.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, living, put, session, there } from "./world.js"

// The service's own watching would keep this process alive.
after(() => void setTimeout(process.exit, 500).unref())
put("home/hierarchy.json", "{}")
put("home/settings.json", '{"buttons":true}')
const { decided } = await import("../server/copy.js"), { newDecision } = await import("../server/approvals.js"), { goThrough } = await import("../server/job-steps.js")
const { jobKind, newJob, resumeJobs } = await import("../server/jobs.js"), { giveAnswer, held, stopWaiting, waitForAnswer } = await import("../server/waiting.js"), { start } = await import("../server/watch.js")
const { sessionOfId } = await import("../server/sessions.js")

const LATE = Number(process.env.LATE ?? 15) * 1000 // the lines after the file
const MANAGERS = [11, 12, 13, 14, 15, 16, 17, 18], file = number => at(`claude/projects/p/${ID(number)}.jsonl`)
const processes = new Map()
for (const number of MANAGERS) {
    session(number, at(`M${number}`))
    processes.set(number, await living(number, at(`M${number}`)))
}
await start()

const until = async (test, ms = 30_000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(20)
    assert.ok(test(), `not within ${ms} ms: ${test}`)
}
const asked = job => sessionOfId(job.session)?.job?.needs ?? null
const part = (id, content, time = Date.now()) => `${JSON.stringify({ type: "assistant", sessionId: "x", timestamp: new Date(time).toISOString(), message: { id, model: "m", stop_reason: content.type === "text" ? "end_turn" : "tool_use", content: [content] } })}\n`
const result = (id, time = Date.now()) => `${JSON.stringify({ type: "user", timestamp: new Date(time).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: id, content: "x" }] } })}\n`
// The lines of a message that wrote the file: they are made now and can be added later.
const ownWork = (path, content) => part("one", { type: "tool_use", id: "w", name: "Write", input: { file_path: path, content } }) + result("w")
const says = (number, id) => appendFileSync(file(number), part(id, { type: "text", text: "Going on." }))
// Its turn is over for the registry, too.
const rests = number => {
    const path = `claude/sessions/${processes.get(number).pid}.json`
    put(path, JSON.stringify({ ...JSON.parse(readFileSync(at(path), "utf8")), status: "idle" }))
}

// A job that waits for a decision of manager number and has its file already. Its session is number + 10.
async function deciding(number, check = () => true) {
    session(number + 10, at(`S${number}`))
    await until(() => sessionOfId(ID(number + 10)))
    const got = {}
    let path = null
    jobKind(`decide-${number}`, goThrough([["deciding", "awaited", async job => {
        job.files = at(`S${number}`)
        path = await newDecision(job, "confirmed")
        writeFileSync(path, "yes")
        Object.assign(got, await decided(job, "confirmed", { path }, "confirm", {}, check))
    }]], () => "Done."))
    const job = await newJob(`decide-${number}`, { session: ID(number + 10), name: "s", manager: { id: ID(number), name: "boss" } })
    await until(() => path && there(`S${number}`, path.split("/").at(-1)))
    return { job, got, path }
}

test("the manager's own work, late or never", { concurrency: true }, async t => {
    await Promise.all([
        t.test("the lines come long after the file: nobody is asked", async () => {
            const { job, got, path } = await deciding(11), lines = ownWork(path, "yes"), end = Date.now() + LATE
            says(11, "one")
            while (Date.now() < end) {
                assert.equal(asked(job), null)
                await wait(200)
            }
            appendFileSync(file(11), lines)
            await until(() => got.text === "yes", 2000)
        }),
        t.test("a turn that ends without them: he is asked; when they come after all, the job goes on by itself", async () => {
            const { job, got, path } = await deciding(12), lines = ownWork(path, "yes")
            rests(12)
            await wait(5000)
            assert.equal(asked(job), null)
            await until(() => asked(job) === "confirm")
            assert.match(job.text, /doesn't show that it wrote this itself/)
            await wait(1000)
            appendFileSync(file(12), lines)
            await until(() => got.text === "yes", 2000)
            assert.equal(job.needs, null)
        }),
        t.test("a forged file: he is asked as soon as the manager is at its next message, and only he decides", async () => {
            const { job, got, path } = await deciding(13)
            appendFileSync(file(13), part("one", { type: "tool_use", id: "o", name: "Write", input: { file_path: path, content: "no" } }) + result("o"))
            says(13, "one")
            await wait(1000)
            assert.equal(asked(job), null)
            says(13, "two")
            await until(() => asked(job) === "confirm", 3000)
            says(13, "three")
            appendFileSync(file(13), `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: `I wrote ${path}: yes` } })}\n`)
            await wait(1000)
            assert.deepEqual([asked(job), got], ["confirm", {}])
            await giveAnswer(job.id, "confirm", {})
            await until(() => got.his)
        }),
        t.test("the manager's process ends: he is asked", async () => {
            const { job } = await deciding(14)
            processes.get(14).kill()
            await until(() => asked(job) === "confirm")
        }),
        t.test("an answer that is still looked at when the proof comes changes nothing any more", async () => {
            let go
            const { job, got, path } = await deciding(15, () => new Promise(resolve => { go = resolve })), lines = ownWork(path, "yes")
            rests(15)
            await until(() => asked(job) === "confirm")
            const answer = giveAnswer(job.id, "confirm", {})
            await until(() => go)
            appendFileSync(file(15), lines)
            await until(() => got.text === "yes", 2000)
            go("his")
            await assert.rejects(answer, { status: 409 })
            assert.equal(got.his, undefined)
        }),
    ])
})

test("a look that ends late leaves the next question alone: it can be answered and called off", async () => {
    for (const end of [id => giveAnswer(id, "confirm", "his"), stopWaiting]) {
        const job = { id: randomUUID() }, late = []
        const first = held(job, {}, (resolve, reject) => void late.push(resolve, reject))
        late[0]("first")
        assert.equal(await first, "first")
        const question = waitForAnswer(job, "confirm").then(answer => answer, ({ message }) => message)
        late.forEach(settle => settle("late"))
        await end(job.id)
        assert.equal(await question, end === stopWaiting ? "Called off." : "his")
    }
})

// A swap as it lies on the disk while he is asked whether the new session works. number: the manager; the old session is number + 20.
async function onDisk(number) {
    const id = randomUUID(), old = number + 20, next = number + 30, folder = at(`R${number}`), files = at(`home/jobs/${id}`)
    session(old, folder)
    put(`R${number}/.agent/file`)
    await wait(50)
    const startedAt = Date.now()
    await wait(50)
    session(next, folder)
    appendFileSync(file(next), part("n", { type: "text", text: "Ready." }))
    await until(() => sessionOfId(ID(old)) && sessionOfId(ID(next))?.model)
    const { seenIn } = await import("../server/wipe.js"), { wipeList } = await import("../server/wipe-list.js"), list = await wipeList(ID(old), { id: ID(next), since: startedAt })
    const job = { id, kind: "swap", session: ID(old), name: "old", folder, manager: { id: ID(number), name: "boss" }, step: "confirming", words: "w", needs: "confirm", text: "please decide", files,
        newSession: ID(next), newFolder: folder, startedAt, started: true, sent: false, sending: false, takesAgent: true, agreed: list.delete.map(({ path }) => path), ...seenIn(list) }
    const { from, since } = { from: statSync(file(number)).size, since: Date.now() }, { createHash } = await import("node:crypto"), path = `${files}/confirmed-code.md`
    put(`home/jobs/${id}/confirmed-code.md`, "yes")
    job.confirmed = { hash: createHash("sha256").update("code").digest("hex"), from, since }
    put(`home/jobs/${id}.json`, JSON.stringify(job))
    return { job, path, old: () => there(`claude/projects/p/${ID(old)}.jsonl`) && there(`R${number}/.agent/file`), next: () => there(`claude/projects/p/${ID(next)}.jsonl`) }
}

test("after a restart a swap that stood at the question looks again first", async () => {
    const [proven, forged, grown] = [await onDisk(16), await onDisk(17), await onDisk(18)]
    for (const [number, { path }] of [[16, proven], [18, grown]]) appendFileSync(file(number), ownWork(path, "yes"))
    // Somebody else has worked in the folder of the third since he saw the list.
    session(9, at("R18"))
    await until(() => sessionOfId(ID(9)))
    says(17, "one")
    says(17, "two")
    await resumeJobs()
    await until(() => !there(`home/jobs/${proven.job.id}.json`))
    assert.ok(!there(`claude/projects/p/${proven.job.session}.jsonl`) && !there("R16/.agent") && proven.next())
    await until(() => asked(forged.job) === "confirm" && asked(grown.job) === "list")
    await wait(500)
    assert.ok(forged.old() && forged.next() && grown.old() && readdirSync(at("home/jobs")).includes(`${forged.job.id}.json`))
})
