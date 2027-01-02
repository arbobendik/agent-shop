// A session that moves to another machine, or has moved, is locked: as long as AGENT_SHOP_HOME/moved/ID exists, nobody starts, wakes or
// messages it on this side. Other programs need to ask no more than whether the file is there, so one that can't be read locks, too.
// In it: {v, state: "ending", "leaving", "away" or "arriving", machine, container, folder, sent: the session with which that folder went out, if
// it is another one, since, ended: the commands of the processes that ended with it, toEnd: those still to be ended, {pid, start}}.
import { lstat, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME, SHOP_HOME } from "./config.js"
import { readIfThere } from "./processes.js"
import { sweep } from "./sweep.js"
import { parse } from "./tail.js"

export const MOVED = join(SHOP_HOME, "moved")
const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const PROJECTS = join(CLAUDE_HOME, "projects")
const fileOf = id => join(MOVED, id)
const asideOf = id => join(MOVED, `${id}.records`), leftOf = id => join(MOVED, `${id}.left`)

export async function movedAs(id) {
    return readIfThere(fileOf(id)).then(text => text === null ? null : parse(text).then(said => said ?? {})).catch(() => ({}))
}
const WORDS = {
    ending: ({ machine }) => `This session is being moved to ${machine ?? "another machine"}.`,
    leaving: ({ machine }) => `This session is being moved to ${machine ?? "another machine"}.`,
    away: ({ machine }) => `This session was moved to ${machine ?? "another machine"}.`,
    arriving: () => "This session is being moved here and can't be used yet.",
}
// Why nothing may be done with it here, or null.
const wordsOf = moved => Object.hasOwn(WORDS, moved.state ?? "") ? WORDS[moved.state](moved) : "This session is locked, because it is being moved."
export async function movedDoubt(id) {
    const moved = await movedAs(id)
    return moved && wordsOf(moved)
}
// All locked sessions by their ids: {state, machine, container, since, text: that sentence}.
export async function readMoved() {
    const all = await Promise.all((await readdir(MOVED)).filter(name => SESSION_ID.test(name)).map(async id => [id, await movedAs(id)]))
    return new Map(all.filter(([, moved]) => moved).map(([id, moved]) => [id, { state: moved.state, machine: moved.machine, container: moved.container, since: moved.since ?? null, text: wordsOf(moved) }]))
}

// Written beside and renamed: a crash leaves the old state or the new one.
export async function setMoved(id, state, { machine = null, container = null, folder = null, sent = null, ended = [], toEnd = [] } = {}) {
    const before = await movedAs(id)
    await mkdir(MOVED, { recursive: true, mode: 0o700 })
    await writeFile(`${fileOf(id)}.new`, JSON.stringify({ v: 1, state, machine, container, folder, sent: sent ?? before?.sent, ended, toEnd, since: Date.now() }), { mode: 0o600 })
    await rename(`${fileOf(id)}.new`, fileOf(id))
}
export const clearMoved = id => rm(fileOf(id), { force: true })

// The session with which this folder went from here into that container, or null: only such a folder may be written to from there. Another
// one for a copy that was made there, or for whoever took the place of it there.
export async function sentWith(id, machine, container, folder) {
    const ids = [id, ...(await namesIn(MOVED)).filter(name => SESSION_ID.test(name) && name !== id)], all = await Promise.all(ids.map(movedAs))
    const place = all.findIndex(moved => typeof folder === "string" && moved?.machine === machine && moved.container === container && moved.folder === folder)
    return place < 0 ? null : all[place].sent ?? ids[place]
}

const namesIn = folder => readdir(folder).then(names => names, error => error.code === "ENOENT" ? [] : Promise.reject(error))
const isThere = path => lstat(path).then(() => true, error => ["ENOENT", "ENOTDIR"].includes(error.code) ? false : Promise.reject(error))
async function carry(from, to, names) {
    for (const project of await namesIn(from)) for (const name of names) if (await isThere(join(from, project, name))) {
        if (await isThere(join(to, project, name))) throw new Error(`${join(to, project, name)} is there already, so nothing is put over it.`)
        await mkdir(join(to, project), { recursive: true, mode: 0o700 })
        await rename(join(from, project, name), join(to, project, name))
    }
}
// The folders in ~/.claude/projects in which a transcript of it lies.
export async function projectsWith(id) {
    const names = await namesIn(PROJECTS), found = await Promise.all(names.map(name => isThere(join(PROJECTS, name, `${id}.jsonl`))))
    return names.filter((_, index) => found[index])
}
// Its transcript and the folder that belongs to it, so that no program that has never heard of the lock can open the old copy either. The
// transcript goes first and comes back last: with it the session is seen. Both can be repeated after an interruption.
export const putAside = id => carry(PROJECTS, asideOf(id), [`${id}.jsonl`, id])
// What came of it before the carrying failed: it goes on there, so this is neither the session nor its old copy.
export async function putLeftAside(id) {
    await rm(leftOf(id), { recursive: true, force: true })
    await carry(PROJECTS, leftOf(id), [`${id}.jsonl`, id])
}
// What came back from the other machine takes the place of the old copy.
export const dropAside = id => Promise.all([asideOf(id), leftOf(id)].map(path => rm(path, { recursive: true, force: true })))
export async function bringBack(id) {
    await carry(asideOf(id), PROJECTS, [id, `${id}.jsonl`])
    await rm(asideOf(id), { recursive: true, force: true })
}
const transcriptIn = async (folder, id) => {
    for (const project of await namesIn(folder)) if (await isThere(join(folder, project, `${id}.jsonl`))) return join(folder, project, `${id}.jsonl`)
    return null
}
// Where the conversation lies as it was when it left: aside, or in its place again after an interruption of bringBack; otherwise null.
export const oldCopyOf = async id => await transcriptIn(asideOf(id), id) ?? transcriptIn(PROJECTS, id)
export const leftCopyOf = id => transcriptIn(leftOf(id), id)

// What still lies here of a session that is on another machine for good or for now: {path, kind, bytes}, as in the list of a deletion.
const copiesOf = id => [leftOf(id), ...["own", "owed"].map(kind => join(MOVED, `${id}.${kind}`)), asideOf(id)]
// The same with its lock, in the order in which it goes: with the old copy the session is seen, and the lock goes last of all.
export const placesOf = id => [...copiesOf(id), fileOf(id)]
export const isOldCopy = (path, id) => `${path}/`.startsWith(`${asideOf(id)}/`)
export const lockFileOf = fileOf
// The folders of ~/.claude/projects from which its transcript was put aside, and where it lies now.
export async function asideFrom(id) {
    const all = await Promise.all((await namesIn(asideOf(id))).map(async project => ({ project, file: join(asideOf(id), project, `${id}.jsonl`) })))
    const found = await Promise.all(all.map(({ file }) => isThere(file)))
    return all.filter((_, index) => found[index])
}
export async function copiesHere(id) {
    if ((await movedAs(id))?.state !== "away") return []
    const found = await Promise.all(copiesOf(id).map(async path => ({ path, kind: "own", bytes: (await sweep(path))?.bytes })))
    return found.filter(({ bytes }) => bytes !== undefined)
}
// The session that has taken its place there may come home into its folder, as it could itself.
export async function handLockOn(id, newId) {
    const { state, machine, container, folder, sent = id } = await movedAs(id) ?? {}
    if (state === "away" && SESSION_ID.test(newId) && !await movedAs(newId)) await setMoved(newId, state, { machine, container, folder, sent })
}
// It was deleted there, at his word. The lock goes last, so an interruption is made good by the next try.
export async function forgetMoved(id) {
    if ((await movedAs(id))?.state !== "away") return
    for (const path of copiesOf(id)) await rm(path, { recursive: true, force: true })
    await clearMoved(id)
}

// The message that lets it go on where it arrived, {text, from, lastActivity}: owed until it stands in its conversation.
const owedOf = id => join(MOVED, `${id}.owed`)
export async function oweWords(id, owed) {
    await writeFile(`${owedOf(id)}.new`, JSON.stringify(owed), { mode: 0o600 })
    await rename(`${owedOf(id)}.new`, owedOf(id))
}
export async function owedWords(id) {
    const text = await readIfThere(owedOf(id))
    return text === null ? null : parse(text)
}
export const forgetOwed = id => rm(owedOf(id), { force: true })
