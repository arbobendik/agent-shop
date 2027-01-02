// The open pages: each has one stream, and says which conversations it shows.
import { isAbsolute } from "node:path"
import { onThere, sessionsThere } from "./containers.js"
import { entriesOf } from "./conversation.js"
import { statesOfMachines } from "./machines.js"
import { Refusal, sendJson } from "./requests.js"
import { elsewhere, everything, onChange } from "./sessions.js"
import { ShownFile } from "./shown-files.js"
import { endThere, isThere, showThere } from "./views-there.js"

const LARGEST_BACKLOG = 16 << 20
const MOST_FILES = 60
const streams = new Map() // number: {send, views: ids of the sessions shown, files: the shown files by path}
let newest = 0

// How much each panel has said so far. A page whose stream broke off sees from it which of its chats missed something.
const said = new Map()
const count = ({ type, panel, panels }) => {
    // A container that is heard again says how much it was meanwhile.
    if (type === "said") for (const [panel, times] of Object.entries(panels)) said.set(panel, times)
    else if (["closed", "renewed"].includes(type)) said.delete(panel)
    else if (panel) said.set(panel, (said.get(panel) ?? 0) + 1)
}
onChange(count)
onThere(count)

// Every line that lists all sessions names the stream, too, and those on other machines; one on what was said, all panels.
const whole = (message, stream) => message.type === "sessions" ? { ...message, stream, machines: statesOfMachines(), sessions: [...message.sessions, ...sessionsThere()] }
    : message.type === "said" ? { type: "said", panels: Object.fromEntries(said) } : message

export function streamEvents(request, response) {
    response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" })
    const number = ++newest
    const send = message => {
        // A page that stopped reading must not fill the memory; it connects again.
        if (response.writableLength > LARGEST_BACKLOG) return response.destroy()
        response.write(JSON.stringify(whole(message, number)) + "\n")
    }
    streams.set(number, { send, views: new Set(), files: new Map() })
    send(everything())
    send({ type: "said" })
    // One that has moved isn't gone: its container's own is told at once.
    const stops = [onChange(message => message.type === "gone" && elsewhere.has(message.id) || send(message)), onThere(send)]
    response.on("close", () => {
        stops.forEach(stop => stop())
        streams.get(number).files.forEach(file => file.close())
        streams.delete(number)
        endThere(number)
    })
}

// Why a path can't be looked at, or null.
const objection = path => !isAbsolute(path) && !path.startsWith("~/") ? "This isn't a whole path, and the folder it counts from isn't known." : path.includes("\0") ? "No file can have this name." : null

// Which conversations and which files a page shows now. A file that can't be shown is answered for on the stream, as one that
// isn't there: the others must not suffer from it.
export function setViews(request, response, [, number], { sessions, files = [] }) {
    const stream = streams.get(Number(number))
    if (!stream) throw new Refusal(404, "This stream has ended.")
    if (!Array.isArray(sessions)) throw new Refusal(400, "The sessions must be a list of ids.")
    if (!Array.isArray(files) || !files.every(path => typeof path === "string")) throw new Refusal(400, "The files must be a list of paths.")
    const all = [...new Set(files)], wanted = all.filter(path => !isThere(path)), good = wanted.filter(path => !objection(path)).slice(0, MOST_FILES)
    stream.views = new Set(sessions)
    for (const [path, file] of stream.files) if (!good.includes(path)) {
        file.close()
        stream.files.delete(path)
    }
    for (const path of good) if (!stream.files.has(path)) stream.files.set(path, new ShownFile(path, stream.send))
    for (const path of wanted) if (!good.includes(path)) stream.send({ type: "file", path, error: objection(path) ?? `Only ${MOST_FILES} files can be open at once. Close another one.` })
    showThere(Number(number), stream.send, sessions, all)
    sendJson(response, 200, {})
}

export function tellViewers(id, read, at) {
    const viewers = [...streams.values()].filter(({ views }) => views.has(id))
    if (viewers.length) for (const entry of entriesOf(read, at)) viewers.forEach(({ send }) => send({ type: "entry", id, entry }))
}
