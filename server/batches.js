// The buttons for several sessions at once. Each session has a job of its own, the same as from its box; a batch says which jobs belong
// together, in which order they go, and what became of them. It lies in AGENT_SHOP_HOME/batches until he has read the outcome.
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { amongOf, DONE } from "./batch-lists.js"
import { SHOP_HOME } from "./config.js"
import { callOffJob, isGoing, jobOf, lastJobOf, newJobs, onJobEnd, saveJob } from "./jobs.js"
import { isAtWork } from "./line.js"
import { notify } from "./notices.js"
import { takerOf } from "./neighbours.js"
import { attempt } from "./queue.js"
import { Refusal } from "./requests.js"
import { allowed, known, onChange, sessionOfId, setBatch } from "./sessions.js"
import { parse } from "./tail.js"
import { notice } from "./wipe.js"
import { shownList } from "./woken.js"

const BATCHES = join(SHOP_HOME, "batches")
const DIGEST = /^[0-9a-f]{64}$/

const batches = new Map() // id: {id, kind, to: where a move goes, at, members: [{id, name, state: "done", "off", "failed" or null, text}], owed: whose managers
// haven't heard yet, told: sentences on who heard, text: the outcome, isClosed: he has read it, and it is only there for what is owed}

const fileOf = id => join(BATCHES, `${id}.json`)
let last = Promise.resolve()
// Written beside and renamed, one after the other.
const save = batch => {
    const text = JSON.stringify(batch), result = last.then(async () => {
        await mkdir(BATCHES, { recursive: true, mode: 0o700 })
        await writeFile(`${fileOf(batch.id)}.new`, text, { mode: 0o600 })
        await rename(`${fileOf(batch.id)}.new`, fileOf(batch.id))
    })
    last = result.catch(() => {})
    return result
}
const keep = batch => attempt(`Batch ${batch.id}`, () => save(batch))

const jobIn = (batch, { id }) => {
    const job = jobOf(id)
    return job?.batch === batch.id ? job : null
}
function describe(batch, member) {
    const { id, name, state, text } = member, job = state ? null : jobIn(batch, member)
    return { id, name, state: state ?? (job?.needs ? "asks" : job && isAtWork(job) ? "works" : "waits"), text: state ? text : job?.text ?? "" }
}
const shownAs = batch => ({ id: batch.id, kind: batch.kind, to: batch.to, at: batch.at, isOver: batch.text !== null, text: batch.text, told: batch.text === null ? [] : toldOf(batch), members: batch.members.map(member => describe(batch, member)) })
// One that is only a part of his click is put together with the others, see joint-batches.js.
let tellPart = () => {}
export const onPart = listener => tellPart = listener
export const shownPart = id => shownAs(batches.get(id))
const show = batch => batch.isClosed || (batch.isPart ? tellPart : setBatch)(shownAs(batch))
onChange(({ type, job }) => type === "job" && batches.has(job.batch) && show(batches.get(job.batch)))

// Several jobs with one click: all begin, or none. ones: {session, name and what its job needs}, in the order in which they go; more: what
// the page needs of all; prepare(jobs, at): before the click counts, which is from the moment in which its file is there, also after a restart.
export async function beginBatch(kind, ones, more = {}, prepare = async () => {}) {
    const id = randomUUID(), at = Date.now(), batch = { id, kind, at, ...more, members: ones.map(({ session, name }) => ({ id: session, name, state: null, text: "" })), owed: [], told: [], text: null }
    await newJobs(kind, ones.map((one, place) => ({ step: "queued", text: "Waits for its turn", ...one, batch: id, batchAt: at, place })), async jobs => {
        await prepare(jobs, at)
        await save(batch)
        batches.set(id, batch)
    })
    show(batch)
    return id
}

// Whether each one's list is still the one he saw is asked when its turn comes.
export async function startHere(kind, sessions, more = {}) {
    const ids = sessions.map(({ id }) => id)
    if (kind !== "copy" && !sessions.every(({ digest, sharedAgentFolder }) => typeof digest === "string" && DIGEST.test(digest) && ["undefined", "boolean"].includes(typeof sharedAgentFolder))) throw new Refusal(400, "Each session needs the digest of the list that he saw.")
    const successors = ids.map(() => randomUUID())
    const unknown = ids.find(id => !sessionOfId(id))
    if (unknown) throw new Refusal(404, `Nothing was started: the session ${unknown} isn't known any more.`)
    return beginBatch(kind, sessions.map(({ id: session, digest, sharedAgentFolder }, place) => ({
        among: amongOf(kind, ids, place, successors), successor: successors[place], session, name: sessionOfId(session).name, folder: sessionOfId(session).folder, digest, seenList: shownList(session, digest), sharedAgentFolder, takesAgent: sharedAgentFolder === true,
    })), more, async (jobs, at) => {
        // That one stops at its box when its turn comes, also when the deletion is over by then; the others go on.
        if (kind !== "wipe") for (const job of jobs) {
            const taker = await takerOf(job, at)
            if (taker) await saveJob(job, { taker })
        }
    })
}

// Closed, it stays until nobody is owed a notice any more.
async function forgetOrKeep(batch) {
    if (!batch.isClosed || batch.owed.length || telling.has(batch)) return keep(batch)
    batches.delete(batch.id)
    await last
    await rm(fileOf(batch.id), { force: true })
}
const batchOf = id => {
    if (!batches.has(id) || batches.get(id).isClosed) throw new Refusal(404, "This is over already.")
    return batches.get(id)
}
// Whatever hasn't begun, and whatever can be called off at its box.
export async function callOff(id) {
    const batch = batchOf(id)
    await Promise.all(batch.members.filter(({ state }) => !state).map(member => jobIn(batch, member)).filter(Boolean).map(job => callOffJob(job).catch(error => {
        if (!(error instanceof Refusal)) throw error
    })))
}
export async function close(id) {
    const batch = batchOf(id)
    if (batch.text === null) throw new Refusal(409, "This isn't over yet.")
    batch.isClosed = true
    setBatch({ id, isGone: true })
    await forgetOrKeep(batch)
}

// Two of the same name are told apart as in the page's popups.
const nameIn = (members, { id, name }) => members.some(other => other.id !== id && other.name === name) ? `${name} (${id.slice(0, 8)})` : name
export function outcome({ kind, members, told }) {
    const by = state => members.filter(member => member.state === state), failed = by("failed"), off = by("off").length
    return [`${by("done").length} ${DONE[kind]}${off ? `, ${off} called off` : ""}${failed.length ? `, ${failed.length} not: ${failed.map(member => `${nameIn(members, member)}, because: ${member.text}`).join(" ")}` : "."}`, ...told].filter(Boolean).join(" ")
}

const owing = ({ owed }) => [...new Map(owed.map(({ manager }) => [manager.id, manager.name]))].map(([id, name]) => isGoing(id) ? `${name} is told if it isn't deleted itself.` : `${name} is told when "buttons" is switched on again.`)

const toldOf = batch => [...batch.told.filter(Boolean), ...owing(batch)]

// Tells each manager once of all its deleted people, when nothing goes on any more but what waits for an answer of his. One that was
// deleted itself hears nothing, and one that still may be waits. What a restart cut off isn't sent again.
const telling = new Map() // batch: whether something has happened meanwhile
async function goOn(batch) {
    if (telling.has(batch)) return void telling.set(batch, true)
    if (batch.members.some(member => !member.state && !jobIn(batch, member)?.needs)) return
    telling.set(batch, false)
    const isGone = id => batch.members.some(member => member.id === id && member.state === "done")
    for (const [id, people] of Object.entries(Object.groupBy(batch.owed, ({ manager }) => manager.id))) {
        const { manager } = people[0], { name } = manager, owed = batch.owed
        if (!owed.includes(people[0]) || isGoing(id) || !allowed.buttons && !isGone(id)) continue
        batch.owed = owed.filter(({ manager }) => manager.id !== id)
        if (isGone(id)) continue
        // Until it is known, this stands there.
        const place = batch.told.push(`${name} may not have heard of it.`) - 1
        await keep(batch)
        // His click on it came in this moment.
        if (isGoing(id)) {
            batch.owed = [...people, ...batch.owed]
            batch.told[place] = ""
            continue
        }
        batch.told[place] = `${name} ${await notify(manager, notice(people))}.`
    }
    if (batch.members.every(({ state }) => state)) batch.text = outcome({ ...batch, told: toldOf(batch) })
    await keep(batch)
    show(batch)
    const hasNews = telling.get(batch)
    telling.delete(batch)
    if (batch.isClosed) await forgetOrKeep(batch)
    if (hasNews) goOn(batch)
}

async function settle(batch, job, { state, text }) {
    const member = batch.members.find(({ id }) => id === job.session)
    if (member.state) return
    Object.assign(member, { state, text })
    // What a move left behind.
    if (state === "done" && job.rest) batch.told.push(`${job.name}:${job.rest}`)
    if (state === "done" && job.kind === "wipe" && job.manager) batch.owed.push({ manager: job.manager, name: job.name, session: job.session, folder: job.folder })
    await keep(batch)
    show(batch)
}
// What others owe a manager waits for the end of its own deletion.
function endOfManager({ kind, session }, { state }) {
    for (const batch of kind === "wipe" ? batches.values() : []) if (batch.owed.some(({ manager }) => manager.id === session)) {
        if (state === "done") batch.owed = batch.owed.filter(({ manager }) => manager.id !== session)
        goOn(batch)
    }
}
onJobEnd(async (job, end) => {
    const batch = batches.get(job.batch)
    if (batch) await settle(batch, job, end)
    return () => {
        endOfManager(job, end)
        if (batch) goOn(batch)
    }
})
// One that asks him doesn't keep the others' managers waiting; and what was owed while the buttons were off is told now.
onChange(({ type, job, buttons }) => {
    if (type === "job" && job.needs && batches.has(job.batch)) goOn(batches.get(job.batch))
    if (type === "sessions" && buttons) for (const batch of batches.values()) if (batch.owed.length) goOn(batch)
})

// Before the jobs go on after a start of the service.
export async function readBatches() {
    await mkdir(BATCHES, { recursive: true, mode: 0o700 })
    for (const name of (await readdir(BATCHES)).filter(name => name.endsWith(".json"))) await attempt(name, async () => {
        const batch = await parse(await readFile(join(BATCHES, name), "utf8"))
        batches.set(batch.id, batch)
    })
}
// A job of a click that never came through isn't one.
export const isBatch = id => batches.has(id)
export const wasStarted = ({ batch, step }) => !batch || step !== "queued" || batches.has(batch)

// Afterwards: what ended in the moment in which the service did is caught up on.
export async function resumeBatches() {
    for (const batch of batches.values()) {
        for (const member of batch.members) if (!member.state && !jobIn(batch, member)) {
            const { id } = member, job = lastJobOf(id)
            Object.assign(member, { state: "failed", text: job?.batch === batch.id ? job.error : known(id) ? "The service ended in that moment; try again." : "The service ended in that moment, and the session isn't there any more." })
        }
        show(batch)
        if (batch.text === null || batch.owed.length) goOn(batch)
        else if (batch.isClosed) await forgetOrKeep(batch)
    }
}
