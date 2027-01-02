// Whether a text reached a session is asked of its transcript, not of what somebody remembers.
import { broughtText } from "./messages.js"
import { inTurn } from "./queue.js"
import { transcriptOf } from "./sessions.js"
import { eachLine, openFile, parse } from "./tail.js"

const withTranscript = (id, job) => inTurn(async () => {
    const transcript = transcriptOf(id), handle = transcript && await openFile(transcript.file)
    if (!handle) throw new Error(`The conversation of ${id} isn't there any more.`)
    const { size } = await handle.stat()
    const outcome = await job(handle, size).then(value => ({ value }), error => ({ error }))
    await handle.close()
    if (outcome.error) throw outcome.error
    return outcome.value
})

export const endOf = id => withTranscript(id, async (_, size) => size)

const LAST_PART = 1 << 20
// The last text a session wrote since a time, or null.
export const lastWords = (id, since) => withTranscript(id, async (handle, size) => {
    let words = null
    await eachLine(handle, Math.max(0, size - LAST_PART), size, async line => {
        const entry = await parse(line).then(value => value, () => null)
        if (entry?.type !== "assistant" || entry.isSidechain || Date.parse(entry.timestamp) < since) return
        words = entry.message.content.filter(({ type }) => type === "text").map(({ text }) => text).join("\n").trim() || words
    })
    return words
})

const BACK = 32 << 20
// When a text was read, and when it came into the inbox, since a time. isWhole: whether all since then was looked at.
export const findSince = (id, text, since) => withTranscript(id, async (handle, size) => {
    const from = Math.max(0, size - BACK), found = { readAt: null, queuedAt: null, isWhole: from === 0 }
    await eachLine(handle, from, size, async line => {
        const entry = await parse(line).then(value => value, () => null), at = Date.parse(entry?.timestamp)
        if (at < since) found.isWhole = true
        const isQueued = entry?.type === "queue-operation" && entry.operation === "enqueue", isRead = entry?.type === "user" || entry?.type === "attachment" && entry.attachment.type === "queued_command"
        if (!(at >= since) || !isQueued && !isRead || broughtText(entry) !== text) return
        found[isQueued ? "queuedAt" : "readAt"] ??= at
    })
    return found
})

// When a text for which isIt says yes was read, if it stands behind the position from; otherwise null.
export const wasGiven = (id, from, isIt) => withTranscript(id, async (handle, size) => {
    let found = null
    await eachLine(handle, from, size, async line => {
        const entry = await parse(line).then(value => value, () => null)
        const isRead = entry?.type === "user" || entry?.type === "attachment" && entry.attachment.type === "queued_command"
        if (isRead && isIt(broughtText(entry))) found ??= Date.parse(entry.timestamp) || Date.now()
    })
    return found
})
