// Whether a text reached a session is asked of its transcript, not of what somebody remembers.
import { broughtText } from "./messages.js"
import { inTurn } from "./queue.js"
import { transcriptOf } from "./sessions.js"
import { eachLine, openFile, parse } from "./tail.js"

const withTranscript = (id, job) => inTurn(async () => {
    const handle = await openFile(transcriptOf(id).file), { size } = await handle.stat()
    const outcome = await job(handle, size).then(value => ({ value }), error => ({ error }))
    await handle.close()
    if (outcome.error) throw outcome.error
    return outcome.value
})

export const endOf = id => withTranscript(id, async (_, size) => size)

// Whether a text for which isIt says yes stands behind the position from.
export const wasGiven = (id, from, isIt) => withTranscript(id, async (handle, size) => {
    let found = false
    await eachLine(handle, from, size, async line => {
        const entry = await parse(line).then(value => value, () => null)
        const isRead = entry?.type === "user" || entry?.type === "attachment" && entry.attachment.type === "queued_command"
        if (isRead && isIt(broughtText(entry))) found = true
    })
    return found
})
