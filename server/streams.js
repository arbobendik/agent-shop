// The open pages: each has one stream, and says which conversations it shows.
import { entriesOf } from "./conversation.js"
import { Refusal, sendJson } from "./requests.js"
import { everything, onChange } from "./sessions.js"

const LARGEST_BACKLOG = 16 << 20
const streams = new Map() // number: {send, views: ids of the sessions shown}
let newest = 0

export function streamEvents(request, response) {
    response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" })
    const number = ++newest
    const send = message => {
        // A page that stopped reading must not fill the memory; it connects again.
        if (response.writableLength > LARGEST_BACKLOG) return response.destroy()
        // Every line that lists all sessions names the stream, too.
        response.write(JSON.stringify(message.type === "sessions" ? { ...message, stream: number } : message) + "\n")
    }
    streams.set(number, { send, views: new Set() })
    send(everything())
    const stop = onChange(send)
    response.on("close", () => {
        stop()
        streams.delete(number)
    })
}

export function setViews(request, response, [, number], { sessions }) {
    const stream = streams.get(Number(number))
    if (!stream) throw new Refusal(404, "This stream has ended.")
    if (!Array.isArray(sessions)) throw new Refusal(400, "The sessions must be a list of ids.")
    stream.views = new Set(sessions)
    sendJson(response, 200, {})
}

export function tellViewers(id, read, at) {
    const viewers = [...streams.values()].filter(({ views }) => views.has(id))
    if (viewers.length) for (const entry of entriesOf(read, at)) viewers.forEach(({ send }) => send({ type: "entry", id, entry }))
}
