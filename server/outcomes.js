// Whatever can take longer than a moment, such as waking a session, doesn't keep its request open: a browser has six connections to the
// service, and with all of them waiting no chat opens and no button works. The page gets a key, and what became of it on its stream.
import { randomUUID } from "node:crypto"
import { setTimeout as wait } from "node:timers/promises"
import { failureOf, Refusal, sendJson } from "./requests.js"
import { tell } from "./sessions.js"

const A_MOMENT = 200
const MOST = 1000
const outcomes = new Map() // key: the answer, or null while it isn't known

export async function answerInTime(response, work) {
    const done = work().then(answer => ({ answer }), error => ({ error })), first = await Promise.race([done, wait(A_MOMENT, null)])
    if (first?.error) throw first.error
    if (first) return sendJson(response, 200, first.answer)
    const key = randomUUID()
    outcomes.set(key, null)
    if (outcomes.size > MOST) outcomes.delete(outcomes.keys().next().value)
    done.then(({ answer, error }) => {
        const said = error ? failureOf(error) : answer
        if (outcomes.has(key)) outcomes.set(key, said)
        tell({ type: "outcome", key, answer: said })
    })
    sendJson(response, 200, { underway: key })
}

export const hasOutcome = key => outcomes.has(key)

// Asked by a page that may have missed it on its stream: {outcome}, null while it isn't known.
export function sendOutcome(request, response, [, key]) {
    if (!outcomes.has(key)) throw new Refusal(404, "Nobody knows any more what became of this.")
    sendJson(response, 200, { outcome: outcomes.get(key) })
}
