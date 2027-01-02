// Keeps the sessions up to date by file notifications.
import { watch } from "node:fs"
import { mkdir, readdir, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { backgroundOf, BACKGROUNDS } from "./backgrounds.js"
import { CLAUDE_HOME, MESSENGER_FOLDER, SHOP_HOME } from "./config.js"
import { readHierarchy } from "./hierarchy.js"
import { setMachines } from "./machines.js"
import { noticeMessage } from "./messages.js"
import { MOVED, noteAllLeft, readMoved } from "./moved.js"
import { notedOf } from "./noted.js"
import { attempt, inTurn, soon } from "./queue.js"
import { REGISTRY, readHolders, tellNewHolders, watchForDeath } from "./registry.js"
import { applySettings, known, lockOf, managerOf, publish, publishAll, record, sessionIds, setHierarchy, setLocks, transcriptOf } from "./sessions.js"
import { noteStarters, readStarters } from "./starters.js"
import { statusOf } from "./status.js"
import { tellViewers } from "./streams.js"
import { parse } from "./tail.js"
import { newTranscript, readOn } from "./transcript.js"

const PROJECTS = join(CLAUDE_HOME, "projects")
const TRANSCRIPT = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/
const BACKGROUND = /^([0-9a-f-]{36})\.(html|json)$/
const folders = new Map() // project folder: its watcher

const ifThere = promise => promise.then(value => value, error => ["ENOENT", "ENOTDIR"].includes(error.code) ? null : Promise.reject(error))

// It gets its place only once it is read: a session without one isn't known, so whatever is told meanwhile would say that it is gone, and
// its record would go.
export async function readTranscript(id, file, { isAnew = false } = {}) {
    const wasKnown = known(id), before = isAnew ? null : transcriptOf(id), transcript = before?.file === file ? before : newTranscript(file, await notedOf(id))
    const unreadable = Math.max(0, transcript.unreadable)
    const isThere = await readOn(transcript, (read, at) => {
        noticeMessage(id, read)
        tellViewers(id, read, at)
    })
    if (isThere && transcript.unreadable > unreadable) console.error(`${file}: ${transcript.unreadable} lines couldn't be read`)
    const subagents = (await ifThere(readdir(join(file.slice(0, -".jsonl".length), "subagents"))) ?? []).filter(name => name.endsWith(".jsonl")).length
    Object.assign(record(id), { transcript: isThere ? transcript : null, subagents })
    // Others may have this one as their manager.
    known(id) === wasKnown ? publish(id) : publishAll()
}

// From its beginning, after what is noted of it has changed.
export const readAnew = id => inTurn(() => readTranscript(id, transcriptOf(id).file, { isAnew: true }))

// What stands in the transcript now, without waiting for a notification.
// One that was deleted meanwhile has nothing more to say.
export const readAgain = id => inTurn(() => transcriptOf(id) && readTranscript(id, transcriptOf(id).file))

async function watchFolder(name) {
    const folder = join(PROJECTS, name)
    const names = await ifThere(readdir(folder))
    if (!names) {
        folders.get(name)?.close()
        return folders.delete(name)
    }
    if (folders.has(name)) return
    const notice = file => {
        const id = file?.match(TRANSCRIPT)?.[1]
        if (id) soon(join(folder, file), () => readTranscript(id, join(folder, file)))
    }
    folders.set(name, watch(folder, (_, file) => notice(file)))
    for (const file of await readdir(folder)) {
        const id = file.match(TRANSCRIPT)?.[1], path = join(folder, file)
        if (id) await attempt(path, () => readTranscript(id, path))
    }
}

// Who started whom is noted once all transcripts are read: before that nobody knows who exists.
let isAllRead = false

async function readRegistry() {
    // The messenger is a tool of ours, no session of his.
    const holders = (await readHolders()).filter(({ folder }) => basename(folder) !== basename(MESSENGER_FOLDER))
    const held = new Map(holders.map(holder => [holder.id, holder]))
    watchForDeath(holders, () => soon(REGISTRY, readRegistry))
    for (const id of new Set([...sessionIds(), ...held.keys()])) record(id).holder = held.get(id) ?? null
    if (isAllRead) await noteStarters(holders, { exists: id => known(id) || lockOf(id) !== null, managerOf })
    publishAll()
    tellNewHolders(holders)
}

async function readBackground(id) {
    const { at, problem } = await backgroundOf(id) ?? {}
    record(id).background = at ? { at, problem } : null
    publish(id)
}

async function readStatus(id) {
    const status = await statusOf(id, picture => {
        const { status } = record(id)
        if (status) status.picture = picture
        publish(id)
    })
    record(id).status = status
    publish(id)
}

// What a session has put there for its box.
const readOwn = name => {
    const [, id, kind] = name.match(BACKGROUND)
    return kind === "html" ? readBackground(id) : readStatus(id)
}

async function readSettings() {
    const text = await ifThere(readFile(join(SHOP_HOME, "settings.json"), "utf8"))
    const settings = text === null ? {} : await parse(text)
    applySettings(settings)
    setMachines(settings.machines)
}

const readLocks = async () => setLocks(await readMoved())

let teamsFolder = null, teamsWatcher = null
async function readTeams() {
    const hierarchy = await readHierarchy()
    setHierarchy(hierarchy)
    if (hierarchy.teamsFolder === teamsFolder) return
    teamsWatcher?.close()
    teamsWatcher = hierarchy.teamsFolder && watch(hierarchy.teamsFolder, () => soon("teams", readTeams))
    teamsFolder = hierarchy.teamsFolder
}

async function readAll() {
    await attempt(REGISTRY, readRegistry)
    for (const name of await readdir(PROJECTS)) await attempt(name, () => watchFolder(name))
    isAllRead = true
    await attempt(REGISTRY, readRegistry)
    for (const name of await readdir(BACKGROUNDS)) if (BACKGROUND.test(name)) await readOwn(name)
}

// checkSettings: called before any session is read, and may end the service.
export async function start(checkSettings = () => {}) {
    for (const folder of [BACKGROUNDS, MOVED]) await mkdir(folder, { recursive: true, mode: 0o700 })
    await attempt("starters.json", readStarters)
    await attempt("hierarchy.json", readTeams)
    await attempt("settings.json", readSettings)
    await attempt("moved", readLocks)
    await attempt("left.json", noteAllLeft)
    checkSettings()
    watch(SHOP_HOME, (_, name) => {
        if (name === "hierarchy.json") soon("teams", readTeams)
        if (name === "settings.json") soon("settings", readSettings)
    })
    watch(BACKGROUNDS, (_, name) => {
        if (BACKGROUND.test(name)) soon(name, () => readOwn(name))
    })
    watch(MOVED, () => soon("moved", readLocks))
    watch(REGISTRY, () => soon(REGISTRY, readRegistry))
    watch(PROJECTS, (_, name) => name && soon(join(PROJECTS, name), () => watchFolder(name)))
    await inTurn(readAll)
}
