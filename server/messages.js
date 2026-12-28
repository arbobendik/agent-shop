// Bendik's words to a session: by the messenger to a living one, as the prompt of a new start to an ended one.
// Delivered means that the text stands in the session's own transcript, not that somebody said so.
import { rm } from "node:fs/promises"
import { isWrapped, startSession } from "./gate.js"
import { keepText } from "./kept.js"
import { sendThroughMessenger } from "./messenger.js"
import { answerInTime } from "./outcomes.js"
import { startOf, waitForEnd } from "./processes.js"
import { atMost } from "./queue.js"
import { readHolders } from "./registry.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, environment, holderOf, sessionOfId, tell, transcriptOf } from "./sessions.js"
import { readAgain } from "./watch.js"
import { ownOf } from "../panel/own.js"
import { noteWaking } from "./woken.js"

const TEXTS = { warning: "FINAL WARNING BEFORE PERMANENT DELETION FOR YOUR ACTIONS", praise: "Good job, continue :)" }
const SUMMARY = "Message from the owner"
const LONGEST_TEXT = 100_000
const TAKEN_WITHIN = 8000 // after the messenger has ended; the text usually stands there before
const READ_WITHIN = 5000 // then the page hears that it waits
const STARTED_WITHIN = 60_000
const ENVELOPE = /<cross-session-message[^>]*>\n([^]*)\n<\/cross-session-message>/
const COMMAND = /<command-name>([^<]*)<\/command-name>[^]*?<command-args>([^]*?)<\/command-args>/

const TRIES = 3
// Nothing has arrived: the process was over before, or another one was faster. Sending again can't send twice.
export class NotTaken extends Refusal {}

function isBeingDeleted(id) {
    const session = sessionOfId(id)
    return !session || session.job?.kind === "wipe" || session.job?.step === "deleting"
}

// Asked directly before a message is sent once more. kind: what held the session when it was sent, if anything did.
export const mayRepeat = (id, { wanted, his, kind }) => wanted() && (!his || !kind || kind === "headless") && !isBeingDeleted(id)

const underway = new Map() // session: {text, taken, read}, each of the two a function to call

const plain = content => typeof content === "string" ? content : (content ?? []).map(part => part.text ?? "").join("\n")

// The text a transcript entry brings from outside, as it was sent.
export function broughtText(entry) {
    const content = plain(entry.type === "queue-operation" ? entry.content : entry.type === "attachment" ? entry.attachment.prompt : entry.message?.content)
    const [, name, args] = content.match(COMMAND) ?? []
    // Claude Code writes the end of its own envelope with a backslash when it stands inside a message.
    return (name ? `${name} ${args}` : content.match(ENVELOPE)?.[1].replaceAll("<\\/cross-session-message", "</cross-session-message") ?? content).trim()
}

export function noticeMessage(id, entry) {
    const message = underway.get(id)
    const isQueued = entry.type === "queue-operation" && entry.operation === "enqueue"
    const isRead = entry.type === "user" || entry.type === "attachment" && entry.attachment.type === "queued_command"
    if (!message || !isQueued && !isRead || broughtText(entry) !== message.text) return
    message.taken()
    if (isRead) message.read(Date.now())
}

const within = (promise, time) => Promise.race([promise, new Promise(resolve => setTimeout(resolve, time, null))])

// When the message was read, or null if the process ended before.
async function readOrOver(id, pid, read) {
    const { over, stop } = waitForEnd(pid), at = await Promise.race([read, over])
    stop()
    if (at) return at
    await readAgain(id)
    return Promise.race([read, null])
}

async function toLiving(holder, text, taken) {
    if (!holder.socket) throw new Refusal(409, "This session's process has no way to take messages.")
    const { failed, said } = await sendThroughMessenger(holder.socket, text, SUMMARY)
    if (!failed && await within(taken, TAKEN_WITHIN) !== null) return
    if (await startOf(holder.pid) !== holder.start) {
        await readAgain(holder.id)
        if (await within(taken, 0) !== null) return
        throw new NotTaken(409, "The session ended before it took the message. Send it again to wake it up.")
    }
    if (failed) throw new Refusal(502, `The message wasn't sent: ${said ?? "the messenger ended without sending it"}`)
    throw new Refusal(504, "The session hasn't taken the message. Sessions that ask for permissions hold such messages back. It isn't sent again.")
}

// To a session that runs in its chat, as he would write it there: the messenger would only bring a message from another session, which
// one that asks for permissions holds back. In the middle of a turn nothing is written down before it is read.
async function toChat(holder, text, taken) {
    const { missing, reason } = await inChat({ session: holder.id, folder: holder.folder, text })
    if (missing) return toLiving(holder, text, taken)
    if (reason) throw new NotTaken(409, reason)
}

// Wakes a session in its chat, where it can ask him: {session, folder, text} becomes {}, {reason} why it didn't start, or {missing}
// when its chat can't: nothing has started then. Given by the panels.
let inChat = async () => ({ missing: "there are no chats here" })
export const wakeInChat = wake => inChat = wake

// Without a window a session can ask nobody: no question with choices, no permission. So his own words wake it in its chat, and
// so does anything else when it runs with permission checks. Answers a sentence about what is missing, or nothing.
async function toEnded(id, text, read, { his, words }) {
    if (!transcriptOf(id)) throw new Refusal(404, "This session isn't known.")
    const { folder } = transcriptOf(id), { model, effort, mode } = await ownOf(id)
    if (!folder || !model || !effort) throw new Refusal(409, "The folder, model or effort of this session isn't known, so it can't be started again.")
    const asks = words || mode !== "bypassPermissions", { missing, reason } = asks ? await inChat({ session: id, folder, text }) : {}
    if (!asks || missing) {
        await withoutChat(id, { folder, model, effort, mode, text, read, his })
        return missing && `The session was woken without its chat and can't ask you anything until it ends: ${missing}.`
    }
    if (reason) throw new NotTaken(409, reason)
    const holder = his ? null : (await readHolders()).findLast(holder => holder.id === id)
    if (holder) noteWaking(id, holder)
    if (await within(read, STARTED_WITHIN) === null) throw new Refusal(504, "The session was started, but the message doesn't stand in its transcript. Its chat may say why.")
}

async function withoutChat(id, { folder, model, effort, mode, text, read, his }) {
    const wrapped = await isWrapped(id, transcriptOf(id))
    const started = await startSession({ id, folder, model, effort, mode, wrapped, prompt: text, resume: true, environment })
    if (!started.ok) throw new NotTaken(409, `Process ${started.held.pid} just took this session. Send the message again.`)
    if (!his) noteWaking(id, { pid: started.pid, start: await startOf(started.pid) })
    const at = await within(readOrOver(id, started.pid, read), STARTED_WITHIN)
    // The text may be meant for this session alone.
    if (at !== null) await rm(started.prompt, { force: true })
    if (at === null) throw new Refusal(504, `The session was started, but the message doesn't stand in its transcript. ${started.log} may say why.`)
}

export function checkedText(given) {
    const text = typeof given === "string" ? given.trim() : ""
    if (!text || text.length > LONGEST_TEXT) throw new Refusal(400, `A message has between 1 and ${LONGEST_TEXT} characters.`)
    return text
}

// {delivered: true, at, missing: a sentence or undefined} or {delivered: false, waiting: sentence}, otherwise a Refusal with the reason. outcome: a promise
// of the time when it was read, or of null if the session ended before. A headless session ends after
// every turn, so a message it didn't take or read wakes it up again, if wanted() still says so then. his: his own click or
// words. Only of those the page hears what became of them, and they don't wake a session he had open himself and closed.
// onlyEnded: never to a living session. words: written by him in a chat.
export async function deliverAndFollow(id, given, { wanted, his = false, onlyEnded = false, words = false, tries = TRIES }) {
    const { kind } = holderOf(id) ?? {}, more = { wanted, his, onlyEnded, words, tries: tries - 1 }
    const again = () => tries > 1 && mayRepeat(id, { wanted, his, kind })
    const { answer, error } = await deliverOnce(id, given, { his, onlyEnded, words }, () => again() ? deliverAndFollow(id, given, more) : null).then(answer => ({ answer }), error => ({ error }))
    if (answer) return answer
    if (!(error instanceof NotTaken) || !again()) throw error
    return deliverAndFollow(id, given, more)
}

// repeat: what to do when the process ended before it read the message; null when nothing can be done.
async function deliverOnce(id, given, { his, onlyEnded, words }, repeat) {
    const text = checkedText(given)
    if (underway.has(id)) throw new Refusal(409, "The message before this one hasn't been read yet.")
    const message = { text }, taken = new Promise(resolve => { message.taken = () => resolve(true) }), read = new Promise(resolve => { message.read = resolve })
    underway.set(id, message)
    const holder = (await readHolders()).findLast(holder => holder.id === id)
    if (holder && onlyEnded) {
        underway.delete(id)
        throw new NotTaken(409, `Process ${holder.pid} has this session.`)
    }
    const { failure, missing } = await (!holder ? toEnded(id, text, read, { his, words }) : holder.kind === "panel" ? toChat(holder, text, taken) : toLiving(holder, text, taken)).then(missing => ({ missing }), failure => ({ failure }))
    if (failure) underway.delete(id)
    if (failure) throw failure
    // A waiting message is lost when the process ends before it has read it.
    const outcome = readOrOver(id, holder?.pid, read).then(async at => {
        underway.delete(id)
        const again = at ? null : await Promise.resolve().then(repeat).then(answer => answer, () => null)
        if (again) return again.outcome
        if (his) tell(at ? { type: "delivered", id, text, at } : { type: "undelivered", id, text })
        return at
    })
    const at = await within(read, READ_WITHIN)
    return at ? { delivered: true, at, missing, outcome } : { delivered: false, waiting: "It stands in the session's inbox and is read after the running step.", outcome }
}

export async function deliver(id, text, options) {
    const { outcome, ...answer } = await deliverAndFollow(id, text, options)
    return answer
}

// Each needs a process of its own for a moment; he can send them to many sessions at once, also from two windows.
const fewAtOnce = atMost(3)
export async function sendFixedText(request, response, [, id], { kind }) {
    if (!Object.hasOwn(TEXTS, kind ?? "")) throw new Refusal(400, "The message must be a warning or a praise.")
    const answer = await fewAtOnce(async () => {
        if (!allowed.buttons) throw new Refusal(403, `Not sent: "buttons" was switched off meanwhile.`)
        return deliver(id, TEXTS[kind], { his: true, wanted: () => allowed.buttons })
    })
    sendJson(response, 200, answer)
}

// What he sent last to each session: {text, answer}. A page that was loaded anew asks again what became of it.
const lastSaid = new Map()
const UNKNOWN = "Nobody knows whether this arrived, because the service was started anew meanwhile. Look into the conversation before you send it again."

export const sendHisText = (request, response, [, id], { text, when, again }) => answerInTime(response, async () => {
    if (again && lastSaid.get(id)?.text !== text) throw new Refusal(409, UNKNOWN)
    if (when !== "turn-end") {
        if (!again) lastSaid.set(id, { text, answer: deliver(id, text, { his: true, words: true, wanted: () => allowed.chat }) })
        return lastSaid.get(id).answer
    }
    await keepText(id, text)
    return { kept: true }
})
