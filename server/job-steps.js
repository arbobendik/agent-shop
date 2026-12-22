// The parts every job in several steps is made of: a message that is sent once, a question to him, the way from step to step.
import { finishJob, saveJob } from "./jobs.js"
import { deliverAndFollow } from "./messages.js"
import { CalledOff, waitFor, waitForAnswer } from "./waiting.js"

// Sends a job's message, once. After a restart in between nobody knows whether it arrived; then he decides.
export async function send(job, id, text) {
    if (job.sent) return
    if (job.sending && !(await ask(job, "resend", {})).send) return
    await saveJob(job, { sending: true, needs: null })
    const { outcome } = await deliverAndFollow(id, text)
    await saveJob(job, { sending: false, sent: true })
    if (await waitFor(job, outcome)) return
    // It ended before it had read the message, so the message wakes it up.
    await saveJob(job, { sent: false })
    return send(job, id, text)
}

export async function ask(job, needs, more) {
    await saveJob(job, { needs, ...more })
    const answer = await waitForAnswer(job, needs)
    await saveJob(job, { needs: null, draft: undefined, list: undefined })
    return answer
}

// steps: [name, what the box says, what is done, whether it belongs to jobs with a manager only (true) or without one only
// (false)]. After a restart a job goes on with the step it was in.
export const goThrough = (steps, result) => async job => {
    const mine = steps.filter(([, , , withManager]) => withManager === undefined || withManager === Boolean(job.manager))
    for (const [step, text, run] of mine.slice(Math.max(0, mine.findIndex(([step]) => step === job.step)))) {
        if (job.step !== step) await saveJob(job, { step, text, needs: null, sending: false, sent: false })
        const failure = await Promise.resolve(job).then(run).then(() => null, error => error)
        if (failure instanceof CalledOff) return finishJob(job, "Called off. Nothing is deleted.")
        if (failure) throw failure
    }
    await finishJob(job, result(job))
}
