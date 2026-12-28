// A shared .agent and the copies and swaps of others: they need it from the click on until they are over, whether a process runs or not.
import assert from "node:assert/strict"
import { setTimeout as wait } from "node:timers/promises"
import { after, beforeEach, test } from "node:test"
import { at, ID, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
put("home/locks/gate")
const { newTranscript, readOn } = await import("../server/transcript.js"), { applySettings, everything, record, sessionOfId, setHierarchy } = await import("../server/sessions.js")
const { startBatch } = await import("../server/batches.js"), { sendLists } = await import("../server/batch-lists.js"), { answerJob } = await import("../server/job-requests.js")
const { finishJob, jobKind, jobOf, newJob, saveJob } = await import("../server/jobs.js"), { startWipe, wipe } = await import("../server/wipe.js"), { wipeList } = await import("../server/wipe-list.js")
// Here they stand open and do nothing.
for (const kind of ["copy", "swap"]) jobKind(kind, () => new Promise(() => {}))
after(() => setTimeout(process.exit, 500).unref())
beforeEach(() => {
    applySettings({ buttons: true })
    setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread: [] })
})

let number = 0
// Ended sessions that worked in these folders: their ids.
async function made(...folders) {
    const ids = []
    for (const folder of folders) {
        const id = ID(++number)
        session(number, at(folder))
        put(`${folder}/.agent/file`)
        await readOn(record(id).transcript = newTranscript(at(`claude/projects/p/${id}.jsonl`)), () => {})
        ids.push(id)
    }
    return ids
}
async function ask(handler, match, body) {
    let answer
    await handler(null, { writeHead: status => { answer = { status } }, end: text => Object.assign(answer, JSON.parse(text)) }, [null, ...match], body)
    return answer
}
const lists = async (...ids) => (await ask(sendLists, [], { kind: "wipe", ids })).sessions
const begins = (session, folder, more = {}, kind = "swap") => newJob(kind, { session, name: "other", folder: at(folder), ...more })
const goes = list => list.delete.some(({ kind }) => kind === "agent"), whyNot = (list, folder) => list.keep.find(({ path }) => path === at(folder, ".agent"))?.reason
const isThere = id => there(`claude/projects/p/${id}.jsonl`)
const until = async test => { while (!test()) await wait(5) }

test("however far it is, it is a reason to keep the .agent, and no box is offered", async () => {
    const [one, two, three] = await made("A", "A", "A")
    const alone = async () => {
        const [list] = await lists(one)
        return [goes(list), list.formerSessions.length, whyNot(list, "A")]
    }
    assert.deepEqual(await alone(), [true, 2, undefined])
    for (const kind of ["swap", "copy"]) for (const more of [{ step: "queued", batch: "b" }, { step: "queued" }, { step: "approving", needs: "approve" }, { step: "confirming", newSession: ID(900) }]) {
        const job = await begins(two, "A", more, kind)
        assert.deepEqual(await alone(), [false, 0, `other is being ${kind === "swap" ? "swapped" : "copied"} and needs it.`], JSON.stringify(more))
        // Of two that are deleted together the last one doesn't take it either.
        assert.deepEqual((await lists(one, three)).map(goes), [false, false])
        await finishJob(job, "")
    }
    await saveJob(await begins(two, "A"), { step: "failed" })
    assert.deepEqual(await alone(), [true, 2, undefined])
})

test("the folder of the new session counts, and where the old one has been", async () => {
    const [one, two, three] = await made("B1", "B2", "B3")
    for (const job of [await begins(two, "B2", { newFolder: at("B1") }), await begins(three, "B1")]) {
        assert.equal(goes((await lists(one))[0]), false)
        await finishJob(job, "")
    }
    assert.equal(goes((await lists(one))[0]), true)
    session(++number, at("B1"), at("B2"))
    const job = await begins(ID(number), "B2")
    assert.equal(goes((await lists(one))[0]), false)
    await finishJob(job, "")
})

test("one that begins while the popup is open changes the list: nothing is deleted, and he is asked", async () => {
    const [one, two] = await made("C", "C"), [{ digest }] = await lists(one), job = await begins(two, "C")
    const single = await ask(startWipe, [one], { digest, sharedAgentFolder: true })
    assert.deepEqual([single.status, whyNot(single, "C"), jobOf(one)], [409, "other is being swapped and needs it.", null])
    const { batch } = await ask(startBatch, [], { kind: "wipe", sessions: [{ id: one, digest, sharedAgentFolder: true }] })
    await until(() => sessionOfId(one).job?.needs === "list")
    assert.ok(there("C/.agent/file") && isThere(one))
    await ask(answerJob, [jobOf(one).id, "list"], { digest: jobOf(one).list.digest })
    await until(() => everything().batches.find(({ id }) => id === batch).isOver)
    assert.ok(there("C/.agent/file") && !isThere(one))
    await finishJob(job, "")
})

const agreed = async (id, sharedWith) => {
    const list = await wipeList(id)
    assert.ok(goes(list))
    return { ...list, agreed: list.delete.map(({ path }) => path), former: [sharedWith], kept: list.keep.map(({ path }) => path) }
}
test("one that begins after the click keeps it, and the outcome says so", async () => {
    const [one, two] = await made("D", "D"), what = await agreed(one, two), job = await begins(two, "D")
    assert.deepEqual(await wipe(what), [{ path: at("D/.agent"), reason: "other is being swapped and needs it." }])
    assert.ok(there("D/.agent/file") && !isThere(one))
    await finishJob(job, "")
})

test("one that begins after the last look at what is there keeps it, and the conversation stays", async () => {
    const [one, two] = await made("E", "E"), what = await agreed(one, two), paths = what.agreed
    let job
    // What he agreed to is compared directly after the look.
    what.agreed = { includes: path => {
        job ??= begins(two, "E")
        return paths.includes(path)
    } }
    await assert.rejects(wipe(what), /^Error: Not finished\. .*E\/\.agent: other is being swapped and needs it\./)
    assert.ok(there("E/.agent/file") && isThere(one))
    await finishJob(await job, "")
})
