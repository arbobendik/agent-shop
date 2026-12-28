// A shared .agent and the copies and swaps of others: they need it from the click on until they are over, whether a process runs or not.
import assert from "node:assert/strict"
import { appendFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { after, beforeEach, test } from "node:test"
import { at, ID, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
put("home/locks/gate")
const { newTranscript, readOn } = await import("../server/transcript.js"), { applySettings, everything, record, sessionOfId, setHierarchy } = await import("../server/sessions.js")
const { startBatch } = await import("../server/batches.js"), { sendLists } = await import("../server/batch-lists.js"), { answerJob, startCopy, startSwap } = await import("../server/job-requests.js")
const { finishJob, jobKind, jobOf, lastJobOf, newJob, saveJob } = await import("../server/jobs.js"), { startWipe, wipe } = await import("../server/wipe.js"), { wipeList } = await import("../server/wipe-list.js"), { swapReason, takerOf, whileTaken } = await import("../server/neighbours.js")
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
        appendFileSync(at(`claude/projects/p/${id}.jsonl`), `${JSON.stringify({ type: "assistant", sessionId: id, cwd: at(folder), effort: "low", timestamp: new Date().toISOString(), message: { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "y" }] } })}\n`)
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

// before: called directly before the request.
async function click(kind, id, before = () => {}) {
    const { digest } = kind === "swap" ? await wipeList(id) : {}
    before()
    return kind === "copy" ? ask(startCopy, [id], {}) : ask(startSwap, [id], { digest })
}
const answered = promise => promise.then(answer => answer, ({ status, message }) => ({ status, message }))
// A deletion that has said what it takes, by a click at its box or as the last step of a swap.
const taking = async (id, folder, kind = "wipe") => {
    const job = await newJob("test", { session: id, name: "taker", folder: at(folder), agreed: [at(folder, ".agent")] })
    return Object.assign(job, { kind, step: "deleting", ...kind === "swap" && { deleting: true } })
}
jobKind("test", () => new Promise(() => {}))

test("while an .agent is being deleted nobody who uses it is copied or swapped, also through a link and when it has just gone", async () => {
    const [one, two, three, free] = await made("F", "F", "G", "H")
    rmSync(at("G/.agent"), { recursive: true })
    symlinkSync(at("F/.agent"), at("G/.agent"))
    for (const way of ["wipe", "swap"]) {
        const job = await taking(one, "F", way)
        for (const kind of ["copy", "swap"]) for (const id of [two, three]) {
            assert.deepEqual(await answered(click(kind, id)), { status: 409, message: `The .agent of the folder of ${sessionOfId(id).name} is being deleted for taker. Look again when that is over.` })
            assert.equal(jobOf(id), null)
        }
        const { status } = await answered(click("copy", free))
        assert.equal(status, 200)
        await finishJob(jobOf(free), "")
        await finishJob(job, "")
    }
    // A swap that only asks him in its last step deletes nothing yet.
    const asking = Object.assign(await taking(one, "F", "swap"), { deleting: undefined })
    assert.equal((await answered(click("copy", two))).status, 200)
    for (const job of [jobOf(two), asking]) await finishJob(job, "")
    const since = Date.now(), as = { session: two, name: "x", folder: at("F") }, linked = { session: three, name: "x", folder: at("G") }
    await whileTaken({ id: one, name: "taker", folder: at("F") }, async () => rmSync(at("F/.agent"), { recursive: true }))
    for (const job of [as, linked]) assert.deepEqual([await takerOf(job, since), await takerOf(job, Date.now() + 1), await takerOf(job)], ["taker", null, null])
})

test("one of several stops, also when its turn comes after the deletion, and the others go on", async () => {
    const [one, two, free] = await made("I", "I", "J"), job = await taking(one, "I")
    const { batch } = await ask(startBatch, [], { kind: "copy", sessions: [{ id: two }, { id: free }] })
    assert.deepEqual([jobOf(two).taker, jobOf(free).taker, batch.length], ["taker", undefined, 36])
    for (const { session } of [jobOf(two), jobOf(free), job]) await finishJob(jobOf(session), "")
})

test("what can't be looked at directly before the deletion counts as in need of it", async () => {
    const [one] = await made("K")
    assert.equal(await swapReason(one, at("K")), null)
    mkdirSync(at("claude/projects/p", `${ID(800)}.jsonl`))
    assert.match(await swapReason(one, at("K")), /^Whether another session needs it isn't certain: .*EISDIR/)
    rmSync(at("claude/projects/p", `${ID(800)}.jsonl`), { recursive: true })
})

test("clicked at the same moment, one of the two sees the other: never accepted and lost", async context => {
    const seen = { kept: 0, refused: 0, late: 0 }
    for (let round = 0; round < 60; round++) {
        const [one, two] = await made(`R${round}`, `R${round}`), list = await wipeList(one), kind = round % 2 ? "copy" : "swap"
        for (let file = 0; file < 30; file++) put(`R${round}/.agent/${file}`)
        // Clicked when all was gone already, it has nothing to lose.
        let isLate
        const [deleted, begun] = await Promise.all([
            wait(Math.random() * 25).then(() => answered(ask(startWipe, [one], { digest: list.digest, sharedAgentFolder: true }))),
            wait(Math.random() * 40).then(() => answered(click(kind, two, () => { isLate = !there(`R${round}/.agent`) }))),
        ])
        await until(() => !jobOf(one))
        const whole = there(`R${round}/.agent/file`) && there(`R${round}/.agent/29`)
        assert.ok(begun.status !== 200 || whole || isLate, `${kind} in round ${round}: ${JSON.stringify([deleted, begun, lastJobOf(one)?.error])}`)
        seen[begun.status !== 200 ? "refused" : whole ? "kept" : "late"]++
        if (jobOf(two)) await finishJob(jobOf(two), "")
    }
    assert.ok(seen.kept > 5 && seen.refused > 5, JSON.stringify(seen))
    context.diagnostic(JSON.stringify(seen))
})
