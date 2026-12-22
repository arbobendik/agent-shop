// What takes several steps: a wipe, a copy, a swap. The state lies in AGENT_SHOP_HOME/jobs, so a restart goes on.
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { attempt } from "./queue.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, setJob, tell } from "./sessions.js"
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
    if (job.kind === "wipe" || job.deleting) throw new Refusal(409, "The deletion has begun, so it can't be called off any more.")
    job.calledOff = true
    stopWaiting(id)
    await saveJob(job, { text: "Is being called off", needs: null })
    sendJson(response, 200, {})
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
    const { id, kind, session, name, step, text, since, needs = null, draft, list, missing, newSession, error = null, willDelete, willStay } = job
    const shown = { id, kind, session, name, step, text, since, needs, draft, list, missing, newSession, error, willDelete, willStay, isDeletion: kind === "wipe" || job.deleting === true, takesAgent: job.takesAgent === true }
    setJob(session, step === "done" ? null : shown)
    tell({ type: "job", job: shown })
}

export async function finishJob(job, text) {
    open.delete(job.session)
    await inOrder(async () => {
        await rm(fileOf(job), { force: true })
        await rm(folderOf(job.id), { recursive: true, force: true })
    })
    publishJob({ ...job, needs: null, draft: undefined, list: undefined, missing: undefined, step: "done", text, since: Date.now() })
}

// A successor in the same folder goes on working in its .agent, so that stays, unless he ticked it in the popup of the swap.
export const keepsAgent = ({ kind, folder, newFolder, takesAgent }) => kind === "swap" && newFolder === folder && takesAgent !== true

// A failure stops the job where it is; the page shows the sentence, also when the disk is full.
const goOn = job => attempt(`Job ${job.kind} of ${job.name}`, () => kinds.get(job.kind)(job).catch(({ message }) =>
    saveJob(job, { error: message, step: "failed" }).catch(error => {
        publishJob(job)
        throw error
    })))

// One job per session at a time. A failed one gives way.
export async function newJob(kind, more) {
    const before = open.get(more.session)
    if (before && before.step !== "failed") throw new Refusal(409, `A ${before.kind} of this session is running already.`)
    const job = { id: randomUUID(), kind, step: "new", text: "", ...more }
    open.set(job.session, job)
    await saveJob(job).catch(({ code }) => {
        before ? open.set(job.session, before) : open.delete(job.session)
        setJob(job.session, null)
        throw new Refusal(507, `Nothing was done: the job can't be saved on the disk (${code}).`)
    })
    if (before) await Promise.all([fileOf(before), folderOf(before.id)].map(path => rm(path, { recursive: true, force: true })))
    goOn(job)
    return job
}

export async function resumeJobs() {
    await mkdir(JOBS, { recursive: true, mode: 0o700 })
    for (const name of (await readdir(JOBS)).filter(name => name.endsWith(".json"))) await attempt(name, async () => {
        const job = await parse(await readFile(join(JOBS, name), "utf8"))
        open.set(job.session, job)
        publishJob(job)
        if (job.step !== "failed") goOn(job)
    })
}
