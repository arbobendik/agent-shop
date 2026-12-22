// The buttons copy and swap, and what the page answers a job: a text he checked, a confirmation, a list he saw.
import { newJob } from "./jobs.js"
import { Refusal, sendJson } from "./requests.js"
import { sessionOfId, transcriptOf } from "./sessions.js"
import { giveAnswer } from "./waiting.js"
import { wipeList } from "./wipe-list.js"
import { seenIn } from "./wipe.js"

const LONGEST_PROMPT = 200_000

async function start(kind, id, more) {
    const session = sessionOfId(id), manager = session?.manager && sessionOfId(session.manager)
    if (!session) throw new Refusal(404, "This session isn't known.")
    const { model, effort } = transcriptOf(id) ?? {}
    if (!model || !effort || !session.folder) throw new Refusal(409, "The folder, model or effort of this session isn't known, so no other can be started like it.")
    return newJob(kind, { session: id, name: session.name, folder: session.folder, manager: manager ? { id: manager.id, name: manager.name } : null, ...more })
}

export const startCopy = async (request, response, [, id]) => sendJson(response, 200, { job: (await start("copy", id, {})).id })

export async function startSwap(request, response, [, id], { digest, sharedAgentFolder }) {
    const list = await wipeList(id)
    if (!list) throw new Refusal(404, "This session isn't known.")
    if (list.digest !== digest) return sendJson(response, 409, { error: "What would be deleted has changed. Look at the new list.", ...list })
    // Its successor will work in the folder, so .agent goes only if he said so. If the text names another folder, he is asked about it.
    const takesAgent = sharedAgentFolder === true, goes = list.delete.filter(({ kind }) => kind !== "agent" || takesAgent), seen = seenIn({ ...list, delete: goes })
    const job = await start("swap", id, { takesAgent, agreed: seen.seen, ...seen })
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
