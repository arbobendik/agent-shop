// The open pages: each has one stream, and says which conversations it shows.
import { isAbsolute } from "node:path"
import { entriesOf } from "./conversation.js"
import { Refusal, sendJson } from "./requests.js"
import { everything, onChange } from "./sessions.js"
import { ShownFile } from "./shown-files.js"

const LARGEST_BACKLOG = 16 << 20
const MOST_FILES = 60
const streams = new Map() // number: {send, views: ids of the sessions shown, files: the shown files by path}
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
    streams.set(number, { send, views: new Set(), files: new Map() })
    send(everything())
    const stop = onChange(send)
    response.on("close", () => {
        stop()
        streams.get(number).files.forEach(file => file.close())
        streams.delete(number)
    })
}

const isPath = path => typeof path === "string" && (isAbsolute(path) || path.startsWith("~/")) && !path.includes("\0")

// Which conversations and which files a page shows now.
export function setViews(request, response, [, number], { sessions, files = [] }) {
    const stream = streams.get(Number(number))
    if (!stream) throw new Refusal(404, "This stream has ended.")
    if (!Array.isArray(sessions)) throw new Refusal(400, "The sessions must be a list of ids.")
    if (!Array.isArray(files) || !files.every(isPath)) throw new Refusal(400, "The files must be a list of whole paths.")
    if (files.length > MOST_FILES) throw new Refusal(400, `At most ${MOST_FILES} files can be open.`)
    stream.views = new Set(sessions)
    for (const [path, file] of stream.files) if (!files.includes(path)) {
        file.close()
        stream.files.delete(path)
    }
    for (const path of files) if (!stream.files.has(path)) stream.files.set(path, new ShownFile(path, stream.send))
    sendJson(response, 200, {})
}

export function tellViewers(id, read, at) {
    const viewers = [...streams.values()].filter(({ views }) => views.has(id))
    if (viewers.length) for (const entry of entriesOf(read, at)) viewers.forEach(({ send }) => send({ type: "entry", id, entry }))
}
