// The parts every job in several steps is made of: a message that is sent once, a question to him, the way from step to step.
import { finishJob, isOpen, saveJob, Stopped } from "./jobs.js"
import { deliverAndFollow } from "./messages.js"
import { allowed, sessionOfId } from "./sessions.js"
import { CalledOff, waitFor, waitForAnswer } from "./waiting.js"

// Sends a job's message, once; write makes its text. After a restart in between nobody knows whether it arrived; then he decides.
export async function send(job, id, write) {
    if (job.sent) return
    if (job.sending && !(await ask(job, "resend", {})).send) return
    await saveJob(job, { sending: true, needs: null })
    const { outcome } = await deliverAndFollow(id, await write(), { wanted: () => isOpen(job) && allowed.buttons })
    await saveJob(job, { sending: false, sent: true })
    if (!await waitFor(job, outcome)) throw new Error("The session ended before it had read the message.")
}

export async function ask(job, needs, more, check) {
    await saveJob(job, { needs, ...more })
    const answer = await waitForAnswer(job, needs, check)
    await saveJob(job, { needs: null, draft: undefined, list: undefined })
    return answer
}

// A session that was started for a job lives on, however the job ends.
const goesOn = ({ newSession }) => newSession && sessionOfId(newSession) ? ` The new session ${sessionOfId(newSession).name} (${newSession}) is there and goes on.` : ""

// steps: [name, what the box says, what is done, whether it belongs to jobs with a manager only (true) or without one only
// (false), whether it only tells the news: then all is done already, and a failure is no more than a part of the outcome].
// After a restart a job goes on with the step it was in.
export const goThrough = (steps, result) => async job => {
    const mine = steps.filter(([, , , withManager]) => withManager === undefined || withManager === Boolean(job.manager))
    for (const [step, text, run, , isNews] of mine.slice(Math.max(0, mine.findIndex(([step]) => step === job.step)))) {
        if (!allowed.buttons && !isNews) throw new Stopped(`Stopped halfway, because "buttons" was switched off. Not done: ${text}. Nothing goes on by itself.${goesOn(job)}`)
        if (job.step !== step) await saveJob(job, { step, text, needs: null, sending: false, sent: false })
        const failure = allowed.buttons ? await Promise.resolve(job).then(run).then(() => null, error => error) : new Error('"buttons" is switched off.')
        if (failure && isNews) await saveJob(job, { needs: null, untold: ` ${job.manager.name} isn't told: ${failure.message}` })
        if (isNews) continue
        if (failure instanceof CalledOff) return finishJob(job, `Called off. Nothing is deleted.${goesOn(job)}`)
        if (failure) throw new Error(`${failure.message}${goesOn(job)}`)
    }
    await finishJob(job, `${result(job)}${job.untold ?? ""}`)
}
