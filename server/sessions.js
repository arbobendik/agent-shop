// What is known of every session, and who gets told when it changes.
import { basename } from "node:path"
import { isAbove } from "./hierarchy.js"
import { starterOf } from "./starters.js"

const records = new Map() // id: {transcript, subagents, holder, background, status, kept, published}
const jobs = new Map() // session: what this service does with it, also with one on another machine
export const shownJob = id => jobs.get(id) ?? null
const listeners = new Set()
const batches = new Map() // id: several jobs that he started with one click, as the page sees them
let hierarchy = { parents: new Map(), managers: new Map(), teamOf: new Map(), unread: ["hierarchy.json"] }
// chat: what he does inside a chat window. buttons: the five buttons, and who is whose manager.
export const allowed = { chat: false, buttons: false }
// What sessions we start get besides the environment of the user's systemd.
export let environment = {}

export const record = id => {
    if (!records.has(id)) records.set(id, { transcript: null, subagents: 0, holder: null, background: null, status: null, kept: null, published: null })
    return records.get(id)
}

// The sessions on other machines and who started them, as containers.js hears of them: only who stands above whom asks for these.
export const elsewhere = new Map()
// Those that move or have moved, as moved.js reads them. The old copy of one that is away gives way as soon as its container is heard.
let locks = new Map()
export const lockOf = id => locks.get(id) ?? null
export const awayIds = () => [...locks.keys()].filter(id => locks.get(id).state === "away")
// Those whose container is gone, see lost.js: {machine, since: when it left, canAsk: whether that machine is there now}.
const lost = new Map()
export function setLost(id, now) {
    now ? lost.set(id, now) : lost.delete(id)
    if (records.has(id)) publish(id)
}
export const known = id => Boolean(records.get(id)?.holder || records.get(id)?.transcript?.lastActivity) && !(lockOf(id)?.state === "away" && elsewhere.has(id))
export const exists = id => known(id) || elsewhere.has(id)

// Who stands above a session: whom he set by hand, then the manager of its team, then whoever started it. One that doesn't exist
// any more counts for nothing.
// undefined: neither by hand nor by a team.
const setFor = (id, { parents, managers }) => parents.get(id) === null ? null : [parents.get(id), managers.get(id)].find(manager => manager && exists(manager))
const startedBy = id => (known(id) ? null : elsewhere.get(id)) ?? starterOf(id)
export function managerOf(id, read = hierarchy) {
    const above = other => {
        const chosen = setFor(other, read), starter = startedBy(other)
        return chosen !== undefined ? chosen : starter && exists(starter) ? starter : null
    }
    const manager = above(id)
    // Whoever started it can have been put below it since.
    return setFor(id, read) === undefined && manager && isAbove(id, manager, above) ? null : manager
}

export const placeOf = id => ({ manager: managerOf(id), team: hierarchy.teamOf.get(id) ?? null })

const DIED = "Its process ended in the middle of a turn"

// What went wrong last and wasn't followed by a good outcome of the same kind. That it stopped outranks a failed test.
function trouble({ transcript, holder }) {
    if (!transcript) return null
    if (transcript.apiTrouble) return { kind: "stopped", ...transcript.apiTrouble }
    if (!holder && transcript.turnOpen) return { kind: "stopped", text: DIED, at: transcript.lastActivity }
    return transcript.testTrouble && { kind: "tests", ...transcript.testTrouble }
}

// What its box shows first: its own words and picture where it has a status file, otherwise what the service finds.
function show({ transcript, holder, status, background }, lock) {
    const call = holder && transcript?.turnOpen ? [...transcript.calls.values()].at(-1) : null, found = transcript?.picture
    const seen = found ? { address: `/picture/${basename(transcript.file, ".jsonl")}/${found.place}`, at: found.at } : null
    const { address, at, problem } = status?.picture ?? {}, picture = address ? { address, at } : seen
    const words = status?.text ? { text: status.text, bad: status.bad, own: "status" }
        : { text: call?.text ?? transcript?.said ?? call?.tool ?? null, bad: Boolean(transcript?.apiTrouble), own: "found" }
    return { eta: status?.eta ?? null, ...words, picture: picture && { ...picture, before: picture.at < transcript?.taskSince }, problem: lock?.text ?? status?.problem ?? problem ?? background?.problem ?? null }
}

function describe(id) {
    const { transcript, subagents, holder, background, kept } = records.get(id)
    const folder = transcript?.folder ?? holder?.folder ?? null
    return {
        id, name: holder?.name || (folder ? basename(folder) : id.slice(0, 8)), title: transcript?.title ?? transcript?.prompt ?? null, folder, machine: null, frames: null,
        kind: holder?.kind ?? null, state: holder?.state ?? "ended", stateSince: holder?.stateSince ?? transcript.lastActivity,
        lastActivity: transcript?.lastActivity ?? holder.startedAt, model: transcript?.model ?? null, effort: transcript?.effort ?? null,
        asks: transcript?.mode !== "bypassPermissions",
        pid: holder?.pid ?? null, ...placeOf(id), subagents,
        facts: {
            since: transcript?.since ?? null,
            errors: transcript?.errors.length ?? 0, lastError: transcript?.errors.at(-1) ?? null,
            failedTests: transcript?.failedTests.length ?? 0, lastFailedTest: transcript?.failedTests.at(-1) ?? null,
        },
        trouble: trouble(records.get(id)), show: show(records.get(id), lockOf(id)), background: background && !background.problem ? { at: background.at } : null, job: jobs.get(id) ?? null, lost: lost.get(id) ?? null,
        // His message that waits for the end of the turn, and whether one can: only where the process ends with the turn.
        kept, canKeep: holder?.endsWithTurn === true,
    }
}

export const transcriptOf = id => records.get(id)?.transcript ?? null
export const unreadTeams = () => hierarchy.unread
export const sessionOfId = id => known(id) ? describe(id) : null
export const holderOf = id => records.get(id)?.holder ?? null
export const sessionIds = () => [...records.keys()]
export const everything = () => ({ type: "sessions", ...allowed, sessions: sessionIds().filter(known).map(describe), batches: [...batches.values()] })
export const onChange = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export const tell = message => listeners.forEach(listener => listener(message))

export function publish(id) {
    const entry = records.get(id)
    if (!known(id)) {
        if (entry.published) tell({ type: "gone", id })
        // What it has put there for its box may come before the session is seen.
        if (!entry.transcript && !entry.background && !entry.status) records.delete(id)
        entry.published = null
        return
    }
    const session = describe(id), text = JSON.stringify(session)
    if (text === entry.published) return
    entry.published = text
    tell({ type: "session", session })
}

export const publishAll = () => sessionIds().forEach(publish)

// Called when they were read, before anybody hears of it.
const lockReaders = new Set()
export const onLocks = reader => lockReaders.add(reader)
export function setLocks(read) {
    locks = read
    lockReaders.forEach(reader => reader())
    publishAll()
}

export function setJob(id, job) {
    job ? jobs.set(id, job) : jobs.delete(id)
    if (records.has(id)) publish(id)
}

export function setBatch(batch) {
    if (JSON.stringify(batches.get(batch.id)) === JSON.stringify(batch)) return
    batch.isGone ? batches.delete(batch.id) : batches.set(batch.id, batch)
    tell({ type: "batch", batch })
}

export function setKept(id, kept) {
    record(id).kept = kept
    publish(id)
}

// Called when other places of the sessions were read.
const readers = new Set()
export const onHierarchy = reader => readers.add(reader)
export function setHierarchy(read) {
    hierarchy = read
    publishAll()
    readers.forEach(reader => reader())
}

export function applySettings(settings) {
    const before = JSON.stringify([allowed, environment])
    environment = settings.environment ?? {}
    for (const name of Object.keys(allowed)) allowed[name] = settings[name] === true
    if (JSON.stringify([allowed, environment]) !== before) tell(everything())
}
