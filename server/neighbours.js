// Who else works in a folder, or did. Its .agent folder may go only if every other session is known not to need it.
import { open, readdir, readlink, realpath } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { isGone, ownerOf } from "./containers.js"
import { openSwaps, openTakers } from "./jobs.js"
import { MOVED, movedAs } from "./moved.js"
import { ancestorsOf, claudeProcesses } from "./processes.js"
import { readHolders, unreadHolders } from "./registry.js"
import { everything, lockedIds, lockOf, unreadTeams } from "./sessions.js"

const PROJECTS = join(CLAUDE_HOME, "projects")
const TRANSCRIPT = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/
const FOLDER = Buffer.from('"cwd":"')
const QUOTE = 34
const CHUNK = 1 << 20
const LONGEST = 1 << 14 // An entry at the edge of a chunk is read again with the next one.
const AT_ONCE = 4

const ifThere = (promise, otherwise) => promise.then(value => value, error => ["ENOENT", "ENOTDIR"].includes(error.code) ? otherwise : Promise.reject(error))

// Every folder a session has been in, from its whole transcript. What was read stays here; next time only the rest is read.
const known = new Map() // file: {offset, folders}
async function readFolders(file) {
    const handle = await ifThere(open(file), null)
    if (!handle) return new Set()
    const { size } = await handle.stat(), before = known.get(file), chunk = Buffer.allocUnsafe(CHUNK)
    const { offset, folders } = before?.offset <= size ? before : { offset: 0, folders: new Set() }
    const failure = await (async () => {
        for (let at = offset; at < size; at += CHUNK - LONGEST) {
            const part = chunk.subarray(0, (await handle.read(chunk, 0, CHUNK, at)).bytesRead)
            for (let from = part.indexOf(FOLDER); from >= 0; from = part.indexOf(FOLDER, from + 1)) {
                let end = from + FOLDER.length
                do end = part.indexOf(QUOTE, end + 1)
                while (end > 0 && part[end - 1] === 92)
                if (end > 0) folders.add(part.toString("utf8", from + FOLDER.length, end))
            }
        }
    })().then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    known.set(file, { offset: Math.max(0, size - LONGEST), folders })
    return folders
}

// {folders: session id: its folders as they stand in JSON, unread: a sentence for each transcript that can't be read}
async function foldersOfAll() {
    const files = [], unread = [], folders = new Map()
    const list = folder => ifThere(readdir(folder), []).catch(({ code }) => {
        unread.push(`${folder} can't be listed: ${code}.`)
        return []
    })
    // Those of sessions that were moved to another machine lie aside.
    const places = [PROJECTS, ...(await list(MOVED)).filter(name => name.endsWith(".records")).map(name => join(MOVED, name))]
    for (const place of places) for (const project of await list(place)) for (const name of await list(join(place, project)))
        if (TRANSCRIPT.test(name)) files.push({ id: name.match(TRANSCRIPT)[1], file: join(place, project, name) })
    const work = async () => {
        for (let next = files.pop(); next; next = files.pop()) {
            const { id, file } = next, found = await readFolders(file).catch(({ code }) => void unread.push(`${file} can't be read: ${code}.`))
            for (const folder of found ?? []) folders.set(id, (folders.get(id) ?? new Set()).add(JSON.parse(`"${folder}"`)))
        }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    // The folder into which it comes home, also of one that began there.
    for (const id of lockedIds()) {
        const { folder } = await movedAs(id) ?? {}
        if (folder) folders.set(id, (folders.get(id) ?? new Set()).add(folder))
    }
    return { folders, unread }
}

// Where a path leads, also when the last part of it isn't there any more; null when more is missing.
async function leadsTo(path) {
    const there = await ifThere(realpath(path), null), link = there ? null : await readlink(path).then(target => target, () => null)
    if (there || link) return there ?? leadsTo(resolve(dirname(path), link))
    const folder = await ifThere(realpath(dirname(path)), null)
    return folder && join(folder, basename(path))
}

// A function that says whether one of some paths uses the folder's .agent, or null when there is none. find: how to follow a path.
async function useOf(folder, unread, find = path => ifThere(realpath(path), null)) {
    const agent = await find(join(folder, ".agent"))
    if (!agent) return null
    const home = await find(folder), looked = new Map()
    const real = path => looked.get(path) ?? looked.set(path, find(path).catch(({ code }) => void unread.push(`${path} can't be looked at: ${code}.`))).get(path)
    const inAgent = path => path === agent || path?.startsWith(`${agent}/`)
    const uses = async path => {
        const [itself, itsAgent] = await Promise.all([real(path), real(join(path, ".agent"))])
        return itself === home || inAgent(itself) || inAgent(itsAgent)
    }
    return async paths => (await Promise.all([...paths].map(uses))).includes(true)
}

// The open copies and swaps of others that use it: by the folder of the old session or of the new one, or by where the old one has been.
const foldersIn = ({ session, folder, newFolder }, folders) => [folder, newFolder, ...folders.get(session) ?? []].filter(Boolean)
async function swapsIn(id, usesOne, folders) {
    const found = []
    for (const job of openSwaps()) if (job.session !== id && await usesOne(foldersIn(job, folders))) found.push(job)
    return found
}
const reasonOf = ({ name, kind }) => `${name} is being ${kind === "copy" ? "copied" : "swapped"} and needs it.`

// Asked once more directly before a folder's .agent goes: why it stays after all, or null.
export async function swapReason(id, folder) {
    const { folders, unread } = await foldersOfAll(), usesOne = await useOf(folder, unread), [job] = usesOne ? await swapsIn(id, usesOne, folders) : []
    return job ? reasonOf(job) : unread.length ? `Whether another session needs it isn't certain: ${unread[0]}` : null
}

const MOST = 100
const taken = [] // the last deletions of an .agent: {session, name, folder, until}
export async function whileTaken({ id, name, folder }, work) {
    const entry = { session: id, name, folder, until: Infinity }
    taken.push(entry)
    if (taken.length > MOST) taken.shift()
    const outcome = await work().then(value => ({ value }), error => ({ error }))
    entry.until = Date.now()
    if (outcome.error) throw outcome.error
    return outcome.value
}
// The name of the session with which the .agent of an open copy or swap is being deleted, or has been since a time; or null.
export async function takerOf(job, since = Infinity) {
    const others = [...openTakers(), ...taken.filter(({ until }) => until >= since)].filter(({ session }) => session !== job.session)
    if (!others.length) return null
    const { folders, unread } = await foldersOfAll()
    for (const { name, folder } of others) if (await (await useOf(folder, unread, leadsTo))?.(foldersIn(job, folders)) || unread.length) return name
    return null
}
export const isTaken = ({ name }, taker) => `The .agent of the folder of ${name} is being deleted for ${taker}.`

// {reason: why the folder's .agent stays, or null; ended: the others that worked there before; isLater: it stays only for sessions that go
// after this one; before: those of gone that used it}. pid: the session's own process. among: when several are deleted, one after the
// other, {gone: those before this one, which count as deleted already, later: those after it}. When several are swapped, {isSwap, gone, later:
// all others and their successors}: somebody goes on in the place of each. For a list only: directly before a deletion only what is really
// gone counts.
export async function neighbours(id, folder, pid, successor = null, { gone = [], later = [], isSwap = false } = {}) {
    const before = isSwap ? [] : gone, own = [id, successor?.id, ...before], { folders, unread } = await foldersOfAll(), holders = await readHolders()
    const usesOne = await useOf(folder, unread)
    if (!usesOne) return { reason: null, ended: [], before: [] }

    const running = [], ended = [], after = [], moved = []
    for (const holder of holders) if (!own.includes(holder.id) && await usesOne([holder.folder, ...folders.get(holder.id) ?? []])) (later.includes(holder.id) ? after : running).push(holder.name ?? holder.id)
    // Also one that doesn't stand in the registry yet, or has moved since.
    const mine = [pid, ...pid ? await ancestorsOf(pid) : [], ...holders.filter(holder => own.includes(holder.id)).map(holder => holder.pid)]
    for (const process of await claudeProcesses()) {
        if (mine.includes(process.pid) || own.includes(process.session)) continue
        const at = await ifThere(readlink(`/proc/${process.pid}/cwd`), null).catch(({ code }) => void unread.push(`The folder of process ${process.pid} can't be read: ${code}.`))
        const isLater = later.includes(process.session) || holders.some(holder => holder.pid === process.pid && later.includes(holder.id))
        if (at && await usesOne([at])) (isLater ? after : running).push(`process ${process.pid}`)
    }
    const { sessions } = everything()
    // In the same order each time: the reason names the first one, and he agrees to the reason, too.
    for (const [other, paths] of [...folders].sort(([one], [other]) => one < other ? -1 : 1)) if (!own.includes(other) && !holders.some(holder => holder.id === other) && await usesOne(paths)) {
        const { name = other, title = null, team = null } = sessions.find(({ id }) => id === other) ?? ownerOf(other)?.sessions.get(other) ?? {}, lock = isGone(other) ? null : lockOf(other)
        // One whose container is gone could be brought back, too, but that is his choice, as with one that has ended.
        if (later.includes(other)) after.push(name)
        else if (lock) moved.push(`${name} was moved to ${lock.machine ?? "another machine"} and needs it when it comes home.`)
        else ended.push({ id: other, name, title, team })
    }
    // In one of several that he selected somebody goes on in the place of each, which the list says already.
    const swaps = (await swapsIn(id, usesOne, folders)).filter(({ session, newSession, successor }) => ![session, newSession, successor].some(one => later.includes(one)))
    const member = ended.find(({ team }) => team)
    unread.push(...(await unreadHolders()).map(pid => `The registry entry of process ${pid} can't be read.`), ...unreadTeams().map(name => `The team list ${name} can't be read.`))
    const reason = swaps.length ? reasonOf(swaps[0]) : running.length ? `${running[0]} is running in this folder.` : moved.length ? moved[0] : member ? `${member.name} of the team ${member.team} belongs to this folder.`
        : unread.length ? `Whether another session needs it isn't certain: ${unread[0]}`
        : after.length ? `${after[0]} is selected, too, and ${isSwap ? "somebody goes on working there in its place" : "needs it until it is deleted itself"}.` : null
    const used = []
    for (const other of before) if (await usesOne(folders.get(other) ?? [])) used.push({ id: other, name: sessions.find(({ id }) => id === other)?.name ?? other })
    return { reason, isLater: !swaps.length && !running.length && !moved.length && !member && !unread.length && after.length > 0, before: used, ended: reason ? [] : ended.map(({ id, name, title }) => ({ id, name, title })).sort((a, b) => a.id < b.id ? -1 : 1) }
}
