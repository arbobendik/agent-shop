// Which processes hold a session now, from ~/.claude/sessions/PID.json, checked against the process itself.
import { spawn } from "node:child_process"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { readLock } from "./locks.js"
import { argumentsOf, kindOfProcess, readIfThere, startOf, takesMore } from "./processes.js"
import { parse } from "./tail.js"

export const REGISTRY = join(CLAUDE_HOME, "sessions")
const REGISTRY_FILE = /^\d+\.json$/
const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

// null when the file is gone or its process is over, and when it can't be read: see unreadHolders.
async function readHolder(name) {
    const text = await readIfThere(join(REGISTRY, name)).catch(() => null)
    const entry = text && await parse(text).then(value => value, () => null)
    if (!SESSION_ID.test(entry?.sessionId) || await startOf(entry.pid) !== entry.procStart) return null
    const lock = await readLock(entry.sessionId), isOurs = lock?.pid === entry.pid, kind = isOurs ? lock.kind : await kindOfProcess(entry.pid)
    return {
        id: entry.sessionId, pid: entry.pid, start: entry.procStart, startedAt: entry.startedAt, name: entry.name, folder: entry.cwd,
        kind, isOurs, socket: entry.messagingSocketPath,
        // One that the service started gets its one message from a file, whatever its start line says.
        endsWithTurn: kind === "headless" && (isOurs || !takesMore(await argumentsOf(entry.pid))),
        state: entry.status ?? "busy", stateSince: entry.statusUpdatedAt ?? entry.startedAt,
    }
}

// Living processes whose entry doesn't say which session they are on: nothing is known of them.
export async function unreadHolders() {
    const found = []
    for (const name of (await readdir(REGISTRY)).filter(name => REGISTRY_FILE.test(name))) {
        const entry = await readFile(join(REGISTRY, name), "utf8").then(parse).then(value => value, ({ code }) => code === "ENOENT" ? "gone" : null), pid = name.slice(0, -".json".length)
        const unread = entry !== "gone" && !(SESSION_ID.test(entry?.sessionId) && entry.procStart && entry.cwd)
        if (unread && await startOf(pid)) found.push(Number(pid))
    }
    return found
}

// Every live process on a session, the newest last.
export async function readHolders() {
    const names = (await readdir(REGISTRY)).filter(name => REGISTRY_FILE.test(name))
    return (await Promise.all(names.map(readHolder))).filter(Boolean).sort((a, b) => a.startedAt - b.startedAt)
}

// Calls back when one of the processes ends. waitpid sleeps in the kernel until then; there is no polling.
let waiter = null, waitedFor = ""
export function watchForDeath(holders, onDeath) {
    const pids = holders.map(holder => String(holder.pid)).sort()
    if (pids.join() === waitedFor) return
    waitedFor = pids.join()
    waiter?.removeAllListeners("exit")
    waiter?.kill()
    waiter = pids.length ? spawn("waitpid", ["--count", "1", ...pids], { stdio: "ignore" }) : null
    waiter?.on("exit", () => {
        waiter = null
        waitedFor = ""
        onDeath()
    })
}

// Listeners get {session, pid, kind, name} once for every new pair of living process and session.
const holderListeners = new Set()
let pairs = new Set()
export const onHolder = listener => holderListeners.add(listener)
export function tellNewHolders(holders) {
    const now = new Map(holders.map(holder => [`${holder.pid} ${holder.start} ${holder.id}`, holder]))
    for (const [pair, { id, pid, kind, name }] of now)
        if (!pairs.has(pair)) holderListeners.forEach(listener => listener({ session: id, pid, kind, name }))
    pairs = new Set(now.keys())
}
