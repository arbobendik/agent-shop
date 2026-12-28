// The buttons for several sessions at once. Each session has a job of its own, the same as from its box; a batch says which jobs belong
// together, in which order they go, and what became of them. It lies in AGENT_SHOP_HOME/batches until he has read the outcome.
import { randomUUID } from "node:crypto"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { checkedIds, DONE } from "./batch-lists.js"
import { SHOP_HOME } from "./config.js"
import { callOffJob, jobOf, newJobs, onJobEnd } from "./jobs.js"
import { attempt } from "./queue.js"
import { Refusal, sendJson } from "./requests.js"
import { onChange, sessionOfId, setBatch } from "./sessions.js"

const BATCHES = join(SHOP_HOME, "batches")
const DIGEST = /^[0-9a-f]{64}$/

const batches = new Map() // id: {id, kind, at, members: [{id, name, state: "done", "off", "failed" or null, text}], text: the outcome,
// isClosed: he has read it}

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
    return { id, name, state: state ?? (job?.needs ? "asks" : job?.step === "queued" ? "waits" : "works"), text: state ? text : job?.text ?? "" }
}
const show = batch => batch.isClosed || setBatch({ id: batch.id, kind: batch.kind, at: batch.at, isOver: batch.text !== null, text: batch.text, members: batch.members.map(member => describe(batch, member)) })
onChange(({ type, job }) => type === "job" && batches.has(job.batch) && show(batches.get(job.batch)))

// All begin, or none. Whether each one's list is still the one he saw is asked when its turn comes.
export async function startBatch(request, response, match, { kind, sessions }) {
    const ids = checkedIds(kind, Array.isArray(sessions) ? sessions.map(session => session?.id) : null)
    if (!sessions.every(({ digest, sharedAgentFolder }) => typeof digest === "string" && DIGEST.test(digest) && ["undefined", "boolean"].includes(typeof sharedAgentFolder))) throw new Refusal(400, "Each session needs the digest of the list that he saw.")
    const unknown = ids.find(id => !sessionOfId(id))
    if (unknown) throw new Refusal(404, `Nothing was started: the session ${unknown} isn't known any more.`)
    const id = randomUUID(), at = Date.now()
    const members = ids.map(id => ({ id, name: sessionOfId(id).name, state: null, text: "" })), batch = { id, kind, at, members, text: null }
    const jobs = sessions.map(({ id: session, digest, sharedAgentFolder }, place) => ({
        batch: id, batchAt: at, place, later: ids.slice(place + 1), session, name: members[place].name, folder: sessionOfId(session).folder, digest, sharedAgentFolder, takesAgent: sharedAgentFolder === true, step: "queued", text: "Waits for its turn",
    }))
    // From the moment in which its file is there the click counts, also after a restart.
    await newJobs(kind, jobs, async () => {
        await save(batch)
        batches.set(id, batch)
    })
    show(batch)
    sendJson(response, 200, { batch: id })
}

async function forgetOrKeep(batch) {
    if (!batch.isClosed) return keep(batch)
    batches.delete(batch.id)
    await last
    await rm(fileOf(batch.id), { force: true })
}
const batchOf = id => {
    if (!batches.has(id) || batches.get(id).isClosed) throw new Refusal(404, "This is over already.")
    return batches.get(id)
}
// Whatever hasn't begun, and whatever can be called off at its box.
export async function callOffBatch(request, response, [, id]) {
    const batch = batchOf(id)
    await Promise.all(batch.members.filter(({ state }) => !state).map(member => jobIn(batch, member)).filter(Boolean).map(job => callOffJob(job).catch(error => {
        if (!(error instanceof Refusal)) throw error
    })))
    sendJson(response, 200, {})
}
export async function closeBatch(request, response, [, id]) {
    const batch = batchOf(id)
    if (batch.text === null) throw new Refusal(409, "This isn't over yet.")
    batch.isClosed = true
    setBatch({ id, isGone: true })
    await forgetOrKeep(batch)
    sendJson(response, 200, {})
}

const names = members => members.map(({ name, text }) => `${name}, because: ${text}`).join(" ")
function outcome({ kind, members }) {
    const by = state => members.filter(member => member.state === state), failed = by("failed"), off = by("off").length
    return `${by("done").length} ${DONE[kind]}${off ? `, ${off} called off` : ""}${failed.length ? `, ${failed.length} not: ${names(failed)}` : "."}`
}

async function goOn(batch) {
    if (batch.members.every(({ state }) => state)) batch.text = outcome(batch)
    await keep(batch)
    show(batch)
}

async function settle(batch, job, { state, text }) {
    const member = batch.members.find(({ id }) => id === job.session)
    if (member.state) return
    Object.assign(member, { state, text })
    await keep(batch)
    show(batch)
}
onJobEnd(async (job, end) => {
    const batch = batches.get(job.batch)
    if (!batch) return () => {}
    await settle(batch, job, end)
    return () => void goOn(batch)
})
