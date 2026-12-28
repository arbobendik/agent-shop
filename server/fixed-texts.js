// The warning and the praise. The page names each press for each session by a key of its own, so that the same one is never sent twice:
// not by a page that was loaded anew, and not when the answer to it got lost on the way.
import { setTimeout as wait } from "node:timers/promises"
import { deliverAndFollow, Unsure } from "./messages.js"
import { answerInTime } from "./outcomes.js"
import { atMost } from "./queue.js"
import { readHolders } from "./registry.js"
import { Refusal } from "./requests.js"
import { allowed, transcriptOf } from "./sessions.js"
import { findSince } from "./was-given.js"

const TEXTS = { warning: "FINAL WARNING BEFORE PERMANENT DELETION FOR YOUR ACTIONS", praise: "Good job, continue :)" }
const KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const MOST = 2000
const UNDERWAY_FOR = 90_000 // what was sent off before the service ended has arrived by then, or never will
const NOT_READ = "The session ended before it had read the message."
const UNKNOWN = "Nobody knows whether this arrived, because the service was started anew meanwhile. Look into the conversation before you send it again."

const records = new Map() // session and key: a promise of {answer} or {error}, or null when the page has heard that it was never sent
let knownSince = Date.now() // since the start of the service, or since a record was forgotten: of all later ones it is known
function remember(name, record) {
    records.set(name, record)
    if (records.size <= MOST) return
    records.delete(records.keys().next().value)
    knownSince = Date.now()
}

const textOf = kind => {
    if (!Object.hasOwn(TEXTS, kind ?? "")) throw new Refusal(400, "The message must be a warning or a praise.")
    return TEXTS[kind]
}
const hear = error => {
    if (error instanceof Refusal) return { error }
    console.error(error)
    return { error: new Unsure(500, "The service failed; its log says why.") }
}
// Each needs a process of its own for a moment; he can send them to many sessions at once, also from two windows.
const fewAtOnce = atMost(3)
const give = (id, text) => fewAtOnce(async () => {
    if (!allowed.buttons) throw new Refusal(403, `Not sent: "buttons" was switched off meanwhile.`)
    return deliverAndFollow(id, text, { his: true, wanted: () => allowed.buttons })
})

export const sendFixedText = (request, response, [, id], { kind, key }) => answerInTime(response, async () => {
    const text = textOf(kind), name = `${id} ${key}`
    if (key !== undefined && !KEY.test(key)) throw new Refusal(400, "The key must be a UUID.")
    if (records.get(name) === null) throw new Refusal(409, "This was given up before it arrived here, so it isn't sent.")
    const sent = records.get(name) ?? give(id, text).then(answer => ({ answer }), hear)
    if (key !== undefined && !records.has(name)) remember(name, sent)
    const { answer, error } = await sent
    if (error) throw error
    return standing(answer)
})

// The answer as it is now: one that waited can have been read since, or lost with its process.
async function standing({ outcome, ...answer }) {
    const at = answer.delivered ? answer.at : await Promise.race([outcome, Promise.resolve()])
    if (at === null) return { error: NOT_READ }
    return at === undefined ? answer : { ...answer, delivered: true, waiting: undefined, at }
}

// What became of a message, sending nothing: the answer of today, {error}, with maybe: true when it can have arrived or still can,
// or {never: true}. ?since=MS&kind=KIND: when the page sent it, and what.
export const tellFixedText = (request, response, [, id, key]) => answerInTime(response, async () => {
    const { searchParams } = new URL(request.url, "http://127.0.0.1"), text = textOf(searchParams.get("kind")), since = Number(searchParams.get("since") || NaN), name = `${id} ${key}`
    if (!Number.isFinite(since)) throw new Refusal(400, "The time of the message is missing.")
    const { answer, error } = await records.get(name) ?? {}
    if (error) return { error: error.message, ...error.maybe && { maybe: true } }
    if (answer) return standing(answer)
    const became = since >= knownSince || records.has(name) ? { never: true } : await whatBecameOf(id, text, since)
    // It came while the transcript was read.
    if (records.get(name)) return { error: UNKNOWN, maybe: true }
    // Whatever of it is still on its way to the service comes too late now.
    if (became.never) remember(name, null)
    return became
})

// Of a message that an earlier run of the service may have sent; only the transcript can say it.
export async function whatBecameOf(id, text, since, { startedAt = knownSince, underwayFor = UNDERWAY_FOR } = {}) {
    if (!transcriptOf(id)) return { error: UNKNOWN, maybe: true }
    const { readAt, queuedAt, isWhole } = await findSince(id, text, since), rest = startedAt + underwayFor - Date.now()
    if (!readAt && rest > 0) return wait(rest).then(() => whatBecameOf(id, text, since, { startedAt, underwayFor }))
    const holder = (await readHolders()).findLast(holder => holder.id === id)
    // A process of that time can still have it in its inbox, or hold it back because the session asks for permissions.
    const isOld = holder && holder.startedAt < startedAt
    if (readAt) return { delivered: true, at: readAt }
    if (queuedAt) return isOld ? { delivered: false, waiting: "It stands in the session's inbox and is read after the running step." } : { error: NOT_READ }
    return isOld || !isWhole ? { error: UNKNOWN, maybe: true } : { never: true }
}
