// The buttons copy and swap, and what the page answers a job: a text he checked, a confirmation, a list he saw.
import { agreedIn, sourceOf } from "./copy.js"
import { newJob } from "./jobs.js"
import { Refusal, sendJson } from "./requests.js"
import { giveAnswer } from "./waiting.js"
import { wipeList } from "./wipe-list.js"

const LONGEST_PROMPT = 200_000

// It begins at once, unless another one needs the same session.
const inLine = () => ({ step: "queued", batchAt: Date.now() })

export const startCopy = async (request, response, [, id]) => sendJson(response, 200, { job: (await newJob("copy", { ...sourceOf(id), ...inLine() })).id })

export async function startSwap(request, response, [, id], { digest, sharedAgentFolder }) {
    const list = await wipeList(id)
    if (!list) throw new Refusal(404, "This session isn't known.")
    if (list.digest !== digest) return sendJson(response, 409, { error: "What would be deleted has changed. Look at the new list.", ...list })
    const job = await newJob("swap", { ...sourceOf(id), ...agreedIn(list, sharedAgentFolder), ...inLine() })
    sendJson(response, 200, { job: job.id })
}

// What a job asks for (its "needs"), and what a valid answer to it is.
const ANSWERS = {
    approve: ({ text }) => typeof text === "string" && text.trim() && text.length <= LONGEST_PROMPT ? text : null,
    confirm: () => true,
    list: ({ digest, sharedAgentFolder }) => typeof digest === "string" ? { digest, sharedAgentFolder } : null,
    missing: ({ choice, text }) => ["again", "as-me", "write"].includes(choice) ? { choice, text } : null,
    resend: ({ send }) => typeof send === "boolean" ? { send } : null,
}

export async function answerJob(request, response, [, id, needs], body) {
    const answer = ANSWERS[needs](body)
    if (answer === null) throw new Refusal(400, "This answer isn't complete.")
    await giveAnswer(id, needs, answer)
    sendJson(response, 200, {})
}
