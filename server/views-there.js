// What the open pages show of other machines. Each container hears what all pages together show of it, because it knows this service as one
// page; what it says of that goes only to the pages that show it. A file there is named SESSION-ID:/path, with any session of its container.
import { onSeenThere, onThere, ownerOf } from "./containers.js"

const FILE = /^([0-9a-f-]{36}):((?:\/|~\/)[^\0]*)$/
const pages = new Map() // number of the stream: {send, sessions, files: {session, path, owner: its container} by their name}
let told = new Set() // the containers that were told of something

export const isThere = name => FILE.test(name)

// sessions and files: everything that this page shows, also of this machine.
export function showThere(number, send, sessions, names) {
    const before = pages.get(number)?.files
    const files = new Map(names.filter(isThere).map(name => [name, before?.get(name) ?? { session: name.match(FILE)[1], path: name.match(FILE)[2] }]))
    pages.set(number, { send, sessions: new Set(sessions), files })
    tellContainers()
}
export function endThere(number) {
    pages.delete(number)
    tellContainers()
}

// Whose a session is can change while it is shown: after a start of this service its container is heard only a moment later.
function findOwner(file, name, send) {
    const owner = ownerOf(file.session)
    if (owner === file.owner) return
    file.owner = owner
    if (!owner) send({ type: "file", path: name, error: "The session of this file isn't known now." })
    // Another page shows it already, so the container says nothing anew.
    else if (owner.files.has(file.path)) send(asShown(owner.files.get(file.path), name))
}
function tellContainers() {
    const views = new Map([...told].map(container => [container, { sessions: new Set(), files: new Set() }]))
    const of = container => views.get(container) ?? views.set(container, { sessions: new Set(), files: new Set() }).get(container)
    for (const { send, sessions, files } of pages.values()) {
        for (const id of sessions) if (ownerOf(id)) of(ownerOf(id)).sessions.add(id)
        for (const [name, file] of files) {
            findOwner(file, name, send)
            if (file.owner) of(file.owner).files.add(file.path)
        }
    }
    for (const [container, { sessions, files }] of views) container.show({ sessions: [...sessions].sort(), files: [...files].sort() })
    told = new Set(views.keys().filter(container => views.get(container).sessions.size || views.get(container).files.size))
}
onThere(({ type, id, session }) => ["session", "gone"].includes(type) && isShown(id ?? session.id) && tellContainers())
const isShown = id => pages.values().some(({ sessions, files }) => sessions.has(id) || files.values().some(({ session }) => session === id))

// Never opened in a program of this desktop.
const asShown = (event, name) => ({ ...event, path: name, frames: ownerOf(name.match(FILE)[1])?.frames, edits: false, program: undefined })

onSeenThere((event, container) => {
    for (const { send, sessions, files } of pages.values()) {
        if (event.type === "entry" && sessions.has(event.id)) send(event)
        if (event.type === "file") for (const [name, { owner, path }] of files) if (owner === container && path === event.path) send(asShown(event, name))
    }
})
