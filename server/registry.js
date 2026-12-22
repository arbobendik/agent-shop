// Which processes hold a session now, from ~/.claude/sessions/PID.json, checked against the process itself.
import { spawn } from "node:child_process"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { parse } from "./tail.js"

export const REGISTRY = join(CLAUDE_HOME, "sessions")
const REGISTRY_FILE = /^\d+\.json$/
const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const readIfThere = file => readFile(file, "utf8").then(text => text, () => null)

// The start time tells a process from a later one with the same number.
export async function startOf(pid) {
    const stat = await readIfThere(`/proc/${pid}/stat`)
    if (stat === null) return null
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
    return fields[0] === "Z" ? null : fields[19]
}

export const argumentsOf = async pid => ((await readIfThere(`/proc/${pid}/cmdline`)) ?? "").split("\0")

const kindOf = args =>
    args.includes("-p") || args.includes("--print") ? "headless" : args.includes("stream-json") ? "editor" : "terminal"

// null when the file is gone, half written or its process is over.
async function readHolder(name) {
    const text = await readIfThere(join(REGISTRY, name))
    const entry = text && await parse(text).then(value => value, () => null)
    if (!SESSION_ID.test(entry?.sessionId) || await startOf(entry.pid) !== entry.procStart) return null
    return {
        id: entry.sessionId, pid: entry.pid, start: entry.procStart, startedAt: entry.startedAt, name: entry.name, folder: entry.cwd,
        kind: kindOf(await argumentsOf(entry.pid)), socket: entry.messagingSocketPath,
        state: entry.status ?? "busy", stateSince: entry.statusUpdatedAt ?? entry.startedAt,
    }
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
