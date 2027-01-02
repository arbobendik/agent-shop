// What takes several steps: a wipe, a copy, a swap. The state lies in AGENT_SHOP_HOME/jobs, so a restart goes on.
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { shownFiles } from "./changed-files.js"
import { SHOP_HOME } from "./config.js"
import { movedDoubt } from "./moved.js"
import { attempt } from "./queue.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, sessionOfId, setJob, tell } from "./sessions.js"
import { parse } from "./tail.js"
import { CalledOff, stopWaiting } from "./waiting.js"

export const JOBS = join(SHOP_HOME, "jobs")
const open = new Map() // session: its job, also one that failed
const kinds = new Map() // kind: the function that goes on with a job of this kind

export const jobKind = (kind, goOn) => kinds.set(kind, goOn)

// Asked before every step that changes something. What it stopped goes on only by a new click with a new list.
export class Stopped extends Error {}
export const mayGoOn = () => {
    if (!allowed.buttons) throw new Stopped(`Stopped: "buttons" is switched off.`)
}

// Neither done, called off nor failed.
export const isOpen = job => open.get(job.session) === job && job.step !== "failed" && !job.calledOff
export function stopIfCalledOff(job) {
    if (job.calledOff) throw new CalledOff("Called off.")
}

// He can call a job off at any moment until the deletion begins. It is remembered, also over a restart, and asked before every
// step and directly before the deletion; whatever runs just now is waited for.
export async function callOff(request, response, [, id]) {
    const job = [...open.values()].find(job => job.id === id && job.step !== "failed")
    if (!job) throw new Refusal(404, "This job is over already.")
    await callOffJob(job)
    sendJson(response, 200, {})
}
export const stoppers = new Map() // job: what ends its work at once when he calls it off
export async function callOffJob(job) {
    if (job.handedOver || job.step === "returning") throw new Refusal(409, job.handedOver ? "The other side has it already, so the move can't be called off any more." : "It is on its way back already.")
    if (job.kind === "wipe" && job.step !== "queued" || job.deleting) throw new Refusal(409, "The deletion has begun, so it can't be called off any more.")
    job.calledOff = true
    stopWaiting(job.id)
    stoppers.get(job.id)?.()
    await saveJob(job, { text: "Is being called off", needs: null })
}

export const fileOf = ({ id }) => join(JOBS, `${id}.json`)
// Texts that agents write for a job.
export const folderOf = id => join(JOBS, id)

// The job's own steps and his calling off can come at the same moment; its file is written by one after the other.
let last = Promise.resolve()
const inOrder = work => {
    const result = last.then(work)
    last = result.catch(() => {})
    return result
}

// Written beside and renamed, so that a crash leaves the old state or the new one. A job that is over isn't written any more.
export function saveJob(job, change = {}) {
    Object.assign(job, change, { since: Date.now() })
    return inOrder(async () => {
        if (open.get(job.session) !== job) return
        await mkdir(JOBS, { recursive: true, mode: 0o700 })
        await writeFile(`${fileOf(job)}.new`, JSON.stringify(job), { mode: 0o600 })
        await rename(`${fileOf(job)}.new`, fileOf(job))
        publishJob(job)
    })
}

function publishJob(job) {
    const { id, kind, batch = null, session, name, step, text, since, needs = null, draft, list, missing, newSession, error = null, willDelete, willStay, machine, to, processes, notice, bytes, of, handedOver, canGoBack } = job
    const shown = { id, kind, batch, session, name, step, text, since, needs, draft, list, missing, newSession, error, willDelete, willStay, machine, to, processes, notice: notice ? shownFiles(notice) : undefined, bytes, of, handedOver, canGoBack, isDeletion: kind === "wipe" || job.deleting === true, takesAgent: job.takesAgent === true }
    setJob(session, step === "done" ? null : shown)
    tell({ type: "job", job: shown })
}

// Called with every job that ends, {state: "done", "off" or "failed", text}, before its file goes. What it answers is called when the
// job is gone.
let onEnd = async () => () => {}
export const onJobEnd = listener => onEnd = listener

// What became of the last job of each session: the service of another machine asks for it when it couldn't hear of the end.
const ended = new Map() // session: {id, kind, state, newSession}
const MOST_ENDED = 1000
function noteEnd({ id, session, kind, newSession = null }, state) {
    ended.delete(session)
    ended.set(session, { id, kind, state, newSession })
    if (ended.size > MOST_ENDED) ended.delete(ended.keys().next().value)
}
export const sendEnded = (request, response, [, id]) => sendJson(response, 200, { ended: jobOf(id) ? null : ended.get(id) ?? null })

export async function finishJob(job, text, state = "done") {
    const after = await onEnd(job, { state, text })
    noteEnd(job, state)
    open.delete(job.session)
    await inOrder(async () => {
        await rm(fileOf(job), { force: true })
        await rm(folderOf(job.id), { recursive: true, force: true })
    })
    publishJob({ ...job, needs: null, draft: undefined, list: undefined, missing: undefined, processes: undefined, step: "done", text, since: Date.now() })
    after()
}

// A successor in the same folder goes on working in its .agent, so that stays, unless he ticked it in the popup of the swap.
export const keepsAgent = ({ kind, folder, newFolder, takesAgent }) => kind === "swap" && newFolder === folder && takesAgent !== true

// A failure stops the job where it is; the page shows the sentence, also when the disk is full.
const goOn = job => attempt(`Job ${job.kind} of ${job.name}`, () => kinds.get(job.kind)(job).catch(async ({ message }) => {
    const unsaved = await saveJob(job, { error: message, step: "failed" }).then(() => null, error => error)
    if (unsaved) publishJob(job)
    await onEnd(job, { state: "failed", text: message }).then(after => after())
    if (unsaved) throw unsaved
}))

// The job a session has now, or null; a failed one is only the last one.
export const lastJobOf = id => open.get(id) ?? null
export const hasJob = id => [...open.values()].some(job => job.id === id)
export const jobOf = id => lastJobOf(id)?.step === "failed" ? null : lastJobOf(id)

// Being deleted or waiting for it, by whatever click.
export const isGoing = id => jobOf(id)?.kind === "wipe"

// The copies and swaps that wait, work or ask him. Their sessions come back to work, also while no process of theirs runs.
export const openSwaps = () => [...open.values()].filter(({ kind, step }) => ["copy", "swap"].includes(kind) && step !== "failed")

// The deletions under way that take an .agent. A deletion says so in its record before it looks for such copies and swaps, and these are
// open before they look for it: so at least one of the two sees the other, also after a restart. A swap in its last step can still ask
// him, for days and with its turn given up: it says so only in the moment in which nothing can stop it any more.
const isDeleting = ({ kind, step, deleting }) => kind === "wipe" ? ["new", "deleting"].includes(step) : Boolean(deleting) && step === "deleting"
export const openTakers = () => [...open.values()].filter(job => isDeleting(job) && job.folder && job.agreed?.includes(join(job.folder, ".agent")))

// One job per session at a time. A failed one gives way. All of them begin or none: commit is what makes them count.
export async function newJobs(kind, all, commit = async () => {}) {
    // A lost one can be deleted, see wipe.js; everything else of one that is locked is out of reach.
    const isFree = session => kind === "move" || kind === "wipe" && sessionOfId(session)?.lost
    const moved = (await Promise.all(all.map(({ session }) => isFree(session) ? null : movedDoubt(session)))).find(Boolean)
    if (moved) throw new Refusal(409, all.length > 1 ? `Nothing was started: ${moved}` : moved)
    const busy = all.map(({ session }) => jobOf(session)).find(Boolean)
    if (busy) throw new Refusal(409, all.length > 1 ? `Nothing was started: a ${busy.kind} of ${busy.name} is running already.` : `A ${busy.kind} of this session is running already.`)
    const jobs = all.map(more => ({ id: randomUUID(), kind, step: "new", text: "", ...more })), before = jobs.map(({ session }) => open.get(session))
    for (const job of jobs) {
        open.set(job.session, job)
        ended.delete(job.session)
    }
    const failure = await Promise.all(jobs.map(job => saveJob(job))).then(() => commit(jobs)).then(() => null, error => error)
    if (failure) {
        jobs.forEach(({ session }, index) => before[index] ? open.set(session, before[index]) : open.delete(session))
        await Promise.all(jobs.map(job => rm(fileOf(job), { force: true }).catch(() => {})))
        for (const { session } of jobs) setJob(session, null)
        if (failure instanceof Refusal) throw failure
        throw new Refusal(507, `Nothing was done: the job can't be saved on the disk (${failure.code}).`)
    }
    await Promise.all(before.filter(Boolean).flatMap(old => [fileOf(old), folderOf(old.id)]).map(path => rm(path, { recursive: true, force: true })))
    jobs.forEach(goOn)
    return jobs
}
export const newJob = async (kind, more, commit) => (await newJobs(kind, [more], commit))[0]

// wasStarted(job): whether a click that began several was through before the service ended.
export async function resumeJobs(wasStarted = () => true) {
    await mkdir(JOBS, { recursive: true, mode: 0o700 })
    const all = []
    for (const name of (await readdir(JOBS)).filter(name => name.endsWith(".json"))) await attempt(name, async () => {
        const job = await parse(await readFile(join(JOBS, name), "utf8"))
        if (!wasStarted(job)) return rm(fileOf(job), { force: true })
        // The service ended before the file of an older job that had failed was removed: that one gives way.
        const other = open.get(job.session), old = other && (job.step === "failed" ? job : other)
        if (old) await rm(fileOf(old), { force: true })
        if (old === job) return
        open.set(job.session, job)
        publishJob(job)
        all.push(job)
    })
    all.filter(job => job.step !== "failed" && lastJobOf(job.session) === job).forEach(goOn)
}
