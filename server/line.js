// Several deletions, copies or swaps that he started with one click don't run all at once: each waits here for its turn, over all
// batches. Those that were at work before a restart come first, then the older batch, then the order in which he saw them.
import { mayGoOn, Stopped } from "./jobs.js"
import { onChange } from "./sessions.js"
import { held } from "./waiting.js"

const AT_ONCE = { wipe: 1 }

const waiting = new Map() // job: {resolve, reject}
const running = new Set()
const rank = ({ step, batchAt, place }) => [step === "queued" ? 1 : 0, batchAt, place]
const isBefore = (one, other) => {
    const [a, b] = [rank(one), rank(other)], at = a.findIndex((value, index) => value !== b[index])
    return at >= 0 && a[at] < b[at]
}

let isLooking = false
// A moment later: after a start of the service all of them are in the line before the first one goes.
function look() {
    if (isLooking) return
    isLooking = true
    setImmediate(() => {
        isLooking = false
        for (const job of [...waiting.keys()].sort((a, b) => isBefore(a, b) ? -1 : 1)) if ([...running].filter(({ kind }) => kind === job.kind).length < AT_ONCE[job.kind]) {
            running.add(job)
            waiting.get(job).resolve()
        }
    })
}
// Nothing in the line goes on by itself after that, also when it is switched on again at once.
const notBegun = () => new Stopped('Not begun, because "buttons" was switched off. Nothing goes on by itself.')
const stopped = new WeakSet() // whose turn it was already, but whose list was still being made
onChange(({ type, buttons }) => {
    if (type !== "sessions" || buttons) return
    waiting.forEach(({ reject }) => reject(notBegun()))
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
    }).then(() => {}, error => {
        leave(job)
        throw error
    })
}
function leave(job) {
    running.delete(job)
    look()
}

// Does the work when the job's turn has come. outside(ask) lets the others go on while he is asked something.
export async function inTurn(job, work) {
    const outside = async ask => {
        leave(job)
        const answer = await ask()
        await enter(job)
        return answer
    }
    await enter(job)
    const failure = await work(outside).then(() => null, error => error)
    leave(job)
    if (failure) throw failure
}
