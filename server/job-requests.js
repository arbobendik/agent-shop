// The buttons copy and swap, and what the page answers a job: a text he checked, a confirmation, a list he saw.
import { agreedIn, sourceOf } from "./copy.js"
import { newJob } from "./jobs.js"
import { isTaken, takerOf } from "./neighbours.js"
import { Refusal, sendJson } from "./requests.js"
import { giveAnswer } from "./waiting.js"
import { wipeList } from "./wipe-list.js"

const LONGEST_PROMPT = 200_000

// It begins at once, unless another one needs the same session.
const inLine = () => ({ step: "queued", batchAt: Date.now() })

// Asked when the job is open already. since: when what he saw was put together.
const refuseIfTaken = since => async ([job]) => {
    const taker = await takerOf(job, since)
    if (taker) throw new Refusal(409, `${isTaken(job, taker)} Look again when that is over.`)
}

export async function startCopy(request, response, [, id]) {
    const since = Date.now(), job = await newJob("copy", { ...sourceOf(id), ...inLine() }, refuseIfTaken(since))
    sendJson(response, 200, { job: job.id })
}

export async function startSwap(request, response, [, id], { digest, sharedAgentFolder }) {
    const since = Date.now(), list = await wipeList(id)
    if (!list) throw new Refusal(404, "This session isn't known.")
    if (list.digest !== digest) return sendJson(response, 409, { error: "What would be deleted has changed. Look at the new list.", ...list })
    const job = await newJob("swap", { ...sourceOf(id), ...agreedIn(list, sharedAgentFolder), ...inLine() }, refuseIfTaken(since))
    sendJson(response, 200, { job: job.id })
}

// What a job asks for (its "needs"), and what a valid answer to it is.
const ANSWERS = {
    approve: ({ text }) => typeof text === "string" && text.trim() && text.length <= LONGEST_PROMPT ? text : null,
    confirm: () => true,
    list: ({ digest, sharedAgentFolder }) => typeof digest === "string" ? { digest, sharedAgentFolder } : null,
    missing: ({ choice, text }) => ["again", "as-me", "write"].includes(choice) ? { choice, text } : null,
    processes: ({ seen }) => Array.isArray(seen) && seen.every(command => typeof command === "string") ? seen : null,
    again: () => true,
    notice: ({ take }) => typeof take === "boolean" ? { take } : null,
    resend: ({ send }) => typeof send === "boolean" ? { send } : null,
}

export async function answerJob(request, response, [, id, needs], body) {
    const answer = ANSWERS[needs](body)
    if (answer === null) throw new Refusal(400, "This answer isn't complete.")
    await giveAnswer(id, needs, answer)
    sendJson(response, 200, {})
}
