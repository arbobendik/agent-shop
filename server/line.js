// Several deletions, copies or swaps that he started with one click don't run all at once: each waits here for its turn, over all
// batches. Those that were at work before a restart come first, then the older batch, then the order in which he saw them. What he
// started at a box alone counts, but waits only for whoever needs the same session.
import { mayGoOn, saveJob, Stopped } from "./jobs.js"
import { onChange, sessionOfId } from "./sessions.js"
import { held } from "./waiting.js"

const GROUP = { wipe: "wipe", copy: "new", swap: "new", move: "move" }
const AT_ONCE = { wipe: 1, new: 2, move: 1 }
const WAITS = "Waits until one of the others is through"

const begun = new Set() // from its first turn until it is over, also while it asks him
const running = new Set()
const waiting = new Map() // job: {resolve, reject}
export const isAtWork = job => running.has(job)
const rank = ({ step, batchAt = 0, place = 0 }) => [step === "queued" ? 1 : 0, batchAt, place]
const isBefore = (one, other) => {
    const [a, b] = [rank(one), rank(other)], at = a.findIndex((value, index) => value !== b[index])
    return at >= 0 && a[at] < b[at]
}

// Who is above it can have been swapped while it waited.
const managerIn = ({ step, session, manager }) => step === "queued" ? sessionOfId(session)?.manager : manager?.id
const asked = job => [job.session, managerIn(job)].filter(Boolean)
const isAboveOrBelow = (one, other) => managerIn(one) === other.session || managerIn(other) === one.session

// Nobody is moved while a copy or swap needs it.
const crosses = (one, other) => [one, other].every(({ kind }) => kind !== "wipe") && (one.kind === "move") !== (other.kind === "move") && asked(one).some(id => asked(other).includes(id))

// before: who waits longer. Nobody is asked by two copies or swaps at the same time; and a manager and its people go one after the
// other, so that nobody's manager is swapped while it is needed.
function hasTurn(job, before) {
    const isOne = other => other !== job && GROUP[job.kind] && GROUP[other.kind] === GROUP[job.kind], others = [...running].filter(isOne)
    if ([...running].some(other => crosses(job, other))) return false
    // Of two moves the second one would stand still, ended and locked, until the files of the first one are carried.
    if ((job.batch || job.kind === "move") && others.length >= AT_ONCE[GROUP[job.kind]]) return false
    if (job.kind === "wipe") return true
    return !others.some(other => asked(other).some(id => asked(job).includes(id)))
        && (job.step !== "queued" || ![...begun, ...before].filter(isOne).some(other => isAboveOrBelow(job, other)))
}

let isLooking = false
// A moment later: after a start of the service all of them are in the line before the first one goes.
function look() {
    if (isLooking) return
    isLooking = true
    setImmediate(() => {
        isLooking = false
        const line = [...waiting.keys()].sort((a, b) => isBefore(a, b) ? -1 : 1), before = []
        for (const job of line) {
            if (hasTurn(job, before)) {
                running.add(job)
                begun.add(job)
                waiting.get(job).resolve()
            } else if ((job.step !== "queued" || !job.batch) && job.text !== WAITS) saveJob(job, { text: WAITS }).catch(error => waiting.get(job)?.reject(error))
            before.push(job)
        }
    })
}
// Nothing in the line goes on by itself after that, also when it is switched on again at once.
const notBegun = (step = "queued") => new Stopped(`${step === "queued" ? "Not begun" : "Stopped halfway"}, because "buttons" was switched off. Nothing goes on by itself.`)
const stopped = new WeakSet() // whose turn it was already, but whose list was still being made
onChange(({ type, buttons }) => {
    if (type !== "sessions" || buttons) return
    waiting.forEach(({ reject }, { step }) => reject(notBegun(step)))
    for (const job of running) if (job.step === "queued") stopped.add(job)
})
// Asked directly before its first step that changes something.
export function mayBegin(job) {
    mayGoOn()
    if (stopped.has(job)) throw notBegun()
}

async function enter(job) {
    // A deletion that has begun says itself how far it came.
    if (job.step === "queued") mayGoOn()
    await held(job, {}, (resolve, reject) => {
        waiting.set(job, { resolve, reject })
        look()
        return () => waiting.delete(job)
    })
    if (job.step !== "queued") await saveJob(job, { text: job.words ?? job.text })
}
function leave(job) {
    running.delete(job)
    look()
}

// Does the work when the job's turn has come. missed(error): he called it off before, or it was stopped.
export async function inTurn(job, work, missed) {
    // The question of before a restart isn't open any more; it is asked again if it still is one.
    if (job.step === "queued" && job.needs) await saveJob(job, { needs: null, list: undefined, text: "Waits for its turn" })
    if (job.step !== "queued") begun.add(job)
    // One that was asking him goes at once, so that he can answer.
    if (job.needs) running.add(job)
    const failure = await (job.needs ? Promise.resolve() : enter(job)).then(() => work(), missed).then(() => null, error => error)
    begun.delete(job)
    leave(job)
    if (failure) throw failure
}

// Lets the others go on while he is asked something.
export async function aside(job, ask) {
    if (!running.has(job)) return ask()
    leave(job)
    const answer = await ask()
    await enter(job)
    return answer
}
