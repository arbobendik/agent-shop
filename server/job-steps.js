// The parts every job in several steps is made of: a message that is sent once, a question to him, the way from step to step.
import { createHash } from "node:crypto"
import { setTimeout as wait } from "node:timers/promises"
import { itIsOff } from "./copy-texts.js"
import { finishJob, isOpen, saveJob, stopIfCalledOff, Stopped } from "./jobs.js"
import { aside, inTurn } from "./line.js"
import { deliver, deliverAndFollow, NotTaken } from "./messages.js"
import { attempt } from "./queue.js"
import { allowed, sessionOfId, transcriptOf } from "./sessions.js"
import { endOf, wasGiven } from "./was-given.js"
import { CalledOff, waitFor, waitForAnswer, waitForEndOfTurn } from "./waiting.js"

const reads = new Map() // job and session: a promise whether the job's last message to it is read
const keyOf = (job, id) => `${job.id} ${id}`
const informed = (job, id) => [...new Set([...job.informed ?? [], id])]

const LOOKS = 10
const PAUSE = 1000
// The text itself can have a code in it, so only its hash is kept.
const hashOf = text => createHash("sha256").update(text.trim()).digest("hex")

// Whether the message that a restart cut off stands in the session's transcript. The messenger may still be on its way.
async function hasArrived(job, id) {
    for (let look = 0; look < LOOKS && !job.calledOff; look++) {
        if (look) await wait(PAUSE)
        if (await wasGiven(id, job.message.from, text => hashOf(text) === job.message.hash)) return true
    }
    return false
}

// Both can be deleted by another click while a job needs them.
export function mustBeThere(id, name) {
    if (!transcriptOf(id)) throw new Error(`${name} isn't there any more.`)
}

// Sends a job's message, once; write makes its text. If a restart came in between and the transcript doesn't show it, nobody
// knows whether it still arrives; then he decides.
export async function send(job, id, write) {
    stopIfCalledOff(job)
    if (job.sent) return
    mustBeThere(id, nameOf(job, id))
    if (job.sending && await hasArrived(job, id)) return saveJob(job, { sending: false, sent: true, informed: informed(job, id) })
    if (job.sending && !(await ask(job, "resend", {})).send) return
    const text = await write(), message = { hash: hashOf(text), from: await endOf(id), at: Date.now() }
    await saveJob(job, { sending: true, message, needs: null })
    stopIfCalledOff(job)
    const { outcome } = await deliverAndFollow(id, text, { wanted: () => isOpen(job) && allowed.buttons }).catch(error => {
        mustBeThere(id, nameOf(job, id))
        throw error
    })
    reads.set(keyOf(job, id), outcome)
    await saveJob(job, { sending: false, sent: true, informed: informed(job, id) })
    if (await waitFor(job, outcome)) return
    mustBeThere(id, nameOf(job, id))
    throw new Error("The session ended before it had read the message.")
}

// Asks with an input of his own: when the session's process has ended, it is started again with the text as its prompt. If
// somebody else starts it first, this waits for the next end; any other refusal ends the step.
export async function askAsHim(job, id, write) {
    for (;;) {
        await waitForEndOfTurn(job, id)
        mustBeThere(id, nameOf(job, id))
        const text = await write(), message = { hash: hashOf(text), from: await endOf(id), at: Date.now() }
        await saveJob(job, { message, sending: false, sent: false })
        stopIfCalledOff(job)
        const { answer, error } = await deliverAndFollow(id, text, { wanted: () => isOpen(job) && allowed.buttons, onlyEnded: true, tries: 1 }).then(answer => ({ answer }), error => ({ error }))
        if (error && !(error instanceof NotTaken)) throw error
        if (error) {
            // The other process is noticed a moment later.
            await wait(PAUSE)
            continue
        }
        reads.set(keyOf(job, id), answer.outcome)
        return saveJob(job, { asMe: false, sent: true, text: job.words, informed: informed(job, id) })
    }
}

// wait: what else can settle the question while he is asked.
export async function ask(job, needs, more, check, wait = waitForAnswer) {
    await saveJob(job, { needs, ...more })
    return aside(job, async () => {
        const answer = await wait(job, needs, check)
        await saveJob(job, { needs: null, draft: undefined, list: undefined, processes: undefined })
        return answer
    })
}

// A session that was started for a job lives on, however the job ends.
const goesOn = ({ newSession, started }) => started ? ` The new session ${sessionOfId(newSession)?.name ?? ""} (${newSession}) is there and goes on.` : ""
const nameOf = (job, id) => id === job.session ? job.name : job.manager.name
const stillThere = job => (job.informed ?? []).filter(id => transcriptOf(id))
const names = job => stillThere(job).map(id => nameOf(job, id)).join(" and ")

// Only who has read a message of the job hears that it is off, and only after that message: one that is still unread can't be
// taken back.
async function tellOff(job) {
    for (const id of stillThere(job)) await attempt(`Telling ${nameOf(job, id)} that the ${job.kind} is off`, async () => {
        const isRead = await (reads.get(keyOf(job, id)) ?? true)
        if (isRead) await deliver(id, itIsOff(job), { wanted: () => allowed.buttons })
    })
    for (const id of job.informed) reads.delete(keyOf(job, id))
}
// What the outcome of a job that ends before its time says about them.
function off(job) {
    if (!stillThere(job).length || job.deleting) return ""
    if (!allowed.buttons) return ` ${names(job)} heard of the ${job.kind} and can't be told that it is off.`
    tellOff(job)
    return ` ${names(job)} will hear that the ${job.kind} is off.`
}
export const calledOff = job => finishJob(job, `Called off. Nothing is deleted.${goesOn(job)}${off(job)}`, "off")

// steps: [name, what the box says, what is done, whether it belongs to jobs with a manager only (true) or without one only
// (false) or with one on another machine ("distant"), whether it only tells the news: then all is done already, and a failure is no more than a part of the outcome].
// After a restart a job goes on with the step it was in. begin: what one of several does when its turn comes.
export const goThrough = (steps, result, begin) => job => inTurn(job, async () => {
    const missed = job.step === "queued" ? await begin(job).then(() => null, error => error) : null
    if (missed instanceof CalledOff) return calledOff(job)
    if (missed) throw missed
    await goSteps(job, steps, result)
}, error => {
    if (error instanceof CalledOff) return calledOff(job)
    throw new Error(`${error.message}${goesOn(job)}${off(job)}`)
})
async function goSteps(job, steps, result) {
    const mine = steps.filter(([, , , withManager]) => withManager === undefined || (withManager === "distant" ? Boolean(job.distant) : withManager === Boolean(job.manager)))
    for (const [step, text, run, , isNews] of mine.slice(Math.max(0, mine.findIndex(([step]) => step === job.step)))) {
        if (job.calledOff && !isNews) return calledOff(job)
        if (!allowed.buttons && !isNews) throw new Stopped(`Stopped halfway, because "buttons" was switched off. Not done: ${text}. Nothing goes on by itself.${goesOn(job)}${off(job)}`)
        if (job.step !== step) await saveJob(job, { step, text, words: text, needs: null, asMe: false, sending: false, sent: false })
        const failure = allowed.buttons ? await Promise.resolve(job).then(run).then(() => null, error => error) : new Error('"buttons" is switched off.')
        if (failure && isNews) await saveJob(job, { needs: null, untold: ` ${(job.manager ?? job.distant).name} isn't told: ${failure.message}` })
        if (isNews) continue
        if (failure instanceof CalledOff || failure && job.calledOff) return calledOff(job)
        if (failure) throw new Error(`${failure.message}${goesOn(job)}${off(job)}`)
    }
    await finishJob(job, `${result(job)}${job.untold ?? ""}`)
}
