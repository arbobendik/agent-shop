// Whatever can take longer than a moment, such as waking a session, doesn't keep its request open: a browser has six connections to the
// service, and with all of them waiting no chat opens and no button works. The page gets a key, and what became of it on its stream.
import { randomUUID } from "node:crypto"
import { setTimeout as wait } from "node:timers/promises"
import { cutBy, failureOf, Refusal, sendJson } from "./requests.js"
import { tell } from "./sessions.js"

const A_MOMENT = 200
const MOST = 1000
const MOST_TEXT = 8 << 20 // of all answers together; one of another machine can be large
const outcomes = new Map() // key: the answer, or null while it isn't known

export const answerInTime = (response, work) => answerWithStatus(response, async () => ({ status: 200, answer: await work() }))
// The same for work that knows the status of its answer, too. isRead: when the whole request is here; a browser stops sending the rest of it
// as soon as it gets an answer.
export async function answerWithStatus(response, work, isRead = Promise.resolve()) {
    const done = work().then(found => found, error => ({ error })), first = await Promise.race([done, isRead.then(() => wait(A_MOMENT, null))])
    if (first?.error) throw first.error
    if (first) return sendJson(response, first.status, { ...first.answer, ...cutBy(first.status) })
    const key = randomUUID()
    outcomes.set(key, null)
    if (outcomes.size > MOST) outcomes.delete(outcomes.keys().next().value)
    done.then(({ status, answer, error }) => {
        const said = error ? failureOf(error) : status < 400 ? answer : { ...answer, isRefused: true, ...cutBy(status) }
        if (outcomes.has(key)) outcomes.set(key, said)
        forgetOldest()
        tell({ type: "outcome", key, answer: said })
    })
    sendJson(response, 200, { underway: key })
}

export const hasOutcome = key => outcomes.has(key)

function forgetOldest() {
    let text = 0
    for (const [key, answer] of [...outcomes].reverse()) if (answer && (text += JSON.stringify(answer).length) > MOST_TEXT) outcomes.delete(key)
}

// Asked by a page that may have missed it on its stream: {outcome}, null while it isn't known.
export function sendOutcome(request, response, [, key]) {
    if (!outcomes.has(key)) throw new Refusal(404, "Nobody knows any more what became of this.")
    sendJson(response, 200, { outcome: outcomes.get(key) })
}
