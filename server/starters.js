// Who started whom. A process of Claude Code has the id of the session that started it in its start environment. That is gone
// when the process ends, so it is written down in starters.json at first sight.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { isAbove } from "./hierarchy.js"
import { readIfThere } from "./processes.js"
import { attempt } from "./queue.js"
import { parse } from "./tail.js"

export const STARTERS_FILE = join(SHOP_HOME, "starters.json")
const STARTER = /(?:^|\0)CLAUDE_CODE_SESSION_ID=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\0|$)/
// What he starts himself, in VSCodium or a terminal, is below nobody, even when an agent once opened the program for him.
const BY_HAND = ["editor", "terminal"]

let starters = new Map() // session: who started it, or null for one that he had open himself when it was first seen
const begun = new Map() // process and its start: what its environment says

export const starterOf = id => starters.get(id) ?? null
// Whether the file names a session, as somebody started or as a starter. gone: sessions that count as deleted already.
export const isNamed = (id, gone = []) => [...starters].some(([other, starter]) => [other, starter].includes(id) && ![other, starter].some(one => gone.includes(one)))

export async function readStarters() {
    const text = await readFile(STARTERS_FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "{}" : Promise.reject(error))
    starters = new Map(Object.entries(await parse(text)))
}

// Written beside and renamed, one change after the other.
let last = Promise.resolve()
const save = () => (last = last.then(() => attempt(STARTERS_FILE, async () => {
    await writeFile(`${STARTERS_FILE}.new`, JSON.stringify(Object.fromEntries(starters), null, 4) + "\n", { mode: 0o600 })
    await rename(`${STARTERS_FILE}.new`, STARTERS_FILE)
})))

// undefined where the process doesn't say it: the service has started it, for a message or a chat of the page.
async function sightOf({ pid, kind, isOurs }) {
    if (isOurs) return undefined
    if (BY_HAND.includes(kind)) return null
    return kind === "headless" ? (await readIfThere(`/proc/${pid}/environ`).catch(() => null))?.match(STARTER)?.[1] : undefined
}

// The first one stays; only when it doesn't exist any more, whoever starts the session again counts. exists and managerOf are
// those of sessions.js.
export async function noteStarters(holders, { exists, managerOf }) {
    const now = new Map(holders.map(holder => [`${holder.pid} ${holder.start}`, holder]))
    for (const key of begun.keys()) if (!now.has(key)) begun.delete(key)
    let isChanged = false
    for (const [key, holder] of now) {
        if (!begun.has(key)) begun.set(key, await sightOf(holder))
        const { id } = holder, starter = begun.get(key), before = starters.get(id)
        if (starter === undefined || before === null || before && exists(before)) continue
        // Somebody below a session can wake it up; that doesn't put it below them.
        if (starter && (!exists(starter) || isAbove(id, starter, managerOf))) continue
        // Its starter is gone and he goes on with it himself.
        if (starter === null && before) continue
        starters.set(id, starter)
        isChanged = true
    }
    if (isChanged) await save()
}

// A new session took the place of another one: whom that one had started is below the new one.
export function replaceStarter(before, after) {
    for (const [id, starter] of starters) if (starter === before) starters.set(id, after)
    return save()
}

export function forgetStarter(id) {
    starters.delete(id)
    for (const [other, starter] of starters) if (starter === id) starters.delete(other)
    // Whom it started can still be running, and would bring it back with the next look.
    for (const [process, starter] of begun) if (starter === id) begun.set(process, undefined)
    return save()
}
