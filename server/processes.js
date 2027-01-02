// What the kernel says about the processes of this machine.
import { spawn } from "node:child_process"
import { readdir, readFile, readlink } from "node:fs/promises"
import { basename } from "node:path"
import { setTimeout as wait } from "node:timers/promises"

// Together one second.
const LOOK_MS = 5
const MOST_LOOKS = 200

// null only when it isn't there: any other failure must not look like a process that is over.
export const readIfThere = file => readFile(file, "utf8").then(text => text, error => ["ENOENT", "ESRCH"].includes(error.code) ? null : Promise.reject(error))

// The start time tells a process from a later one with the same number.
export async function startOf(pid) {
    const stat = await readIfThere(`/proc/${pid}/stat`)
    if (stat === null) return null
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
    return fields[0] === "Z" ? null : fields[19]
}

// {over, stop}: over resolves to null once the process has ended. waitpid sleeps in the kernel until then.
export function waitForEnd(pid) {
    const waiter = spawn("waitpid", [String(pid)], { stdio: "ignore" })
    return { over: new Promise(resolve => waiter.once("exit", () => resolve(null))), stop: () => waiter.kill() }
}

// One that ends by itself in this moment needs no signal any more.
export const signal = async (pid, name) => Promise.resolve().then(() => process.kill(pid, name)).catch(error => error.code === "ESRCH" ? null : Promise.reject(error))

export const argumentsOf = async pid => ((await readIfThere(`/proc/${pid}/cmdline`)) ?? "").split("\0")

const isClaude = args => args.slice(0, 3).some(part => basename(part) === "claude")

// The session a start line of Claude Code writes to, or null. A fork only reads the one it resumes.
export function sessionOf(args) {
    if (!isClaude(args)) return null
    const end = args.indexOf("--"), options = end < 0 ? args : args.slice(0, end)
    const value = names => options.map((option, index) => names.includes(option) ? options[index + 1]
        : names.includes(option.split("=")[0]) ? option.slice(option.indexOf("=") + 1) : null).find(Boolean) ?? null
    return value(["--session-id"]) ?? (options.includes("--fork-session") ? null : value(["--resume", "-r"]))
}

export const kindOf = args =>
    args.includes("-p") || args.includes("--print") ? "headless" : args.includes("stream-json") ? "editor" : "terminal"

// Whether a headless process can get further messages from whoever started it, and so doesn't end with its turn.
export const takesMore = args => args.some((part, index) => part === "--input-format=stream-json" || part === "--input-format" && args[index + 1] === "stream-json")

// A program that a session starts shows the start line of its starter, or parts of it, until it has become itself, mostly for less
// than a millisecond. So one that seems to be on the session of its starter is asked again; one that goes on saying it counts.
async function ownArguments({ pid, args }, sessions) {
    const starter = await parentOf(pid), session = sessions.get(starter)
    // Over since its line was read.
    if (!starter) return []
    for (let asked = 0; session && sessionOf(args) === session && asked < MOST_LOOKS; asked++) {
        await wait(LOOK_MS)
        args = await argumentsOf(pid)
    }
    return args
}

// Every process of Claude Code, also before it stands in the registry: [{pid, kind, session}].
export async function claudeProcesses() {
    const pids = (await readdir("/proc")).filter(name => /^\d+$/.test(name))
    const all = await Promise.all(pids.map(async pid => ({ pid: Number(pid), args: await argumentsOf(pid) }))), claude = all.filter(({ args }) => isClaude(args))
    const sessions = new Map(claude.map(({ pid, args }) => [pid, sessionOf(args)])), found = await Promise.all(claude.map(async one => ({ pid: one.pid, args: await ownArguments(one, sessions) })))
    return found.filter(({ args }) => isClaude(args)).map(({ pid, args }) => ({ pid, kind: kindOf(args), session: sessionOf(args) }))
}

export const startedOn = async id => (await claudeProcesses()).filter(({ session }) => session === id)

const parentOf = async pid => {
    const stat = await readIfThere(`/proc/${pid}/stat`)
    return Number(stat?.slice(stat.lastIndexOf(")") + 2).split(" ")[1])
}

// The page's own chats run like those of VSCodium, but below the background process of their folder (panel/host.js).
export async function kindOfProcess(pid) {
    const kind = kindOf(await argumentsOf(pid))
    return kind === "editor" && (await argumentsOf(await parentOf(pid))).some(part => part.endsWith("/panel/host.js")) ? "panel" : kind
}

export async function ancestorsOf(pid) {
    const found = []
    for (let above = await parentOf(pid); above > 1; above = await parentOf(above)) found.push(above)
    return found
}

// Which programs work in a folder or have a file in it open: ["python (1234)"].
export async function programsIn(folder) {
    const isIn = link => readlink(link).then(path => path === folder || path.startsWith(`${folder}/`), () => false)
    const pids = (await readdir("/proc")).filter(name => /^\d+$/.test(name) && Number(name) !== process.pid)
    const found = await Promise.all(pids.map(async pid => {
        const files = await readdir(`/proc/${pid}/fd`).then(names => names.map(name => `/proc/${pid}/fd/${name}`), () => [])
        return (await Promise.all([`/proc/${pid}/cwd`, ...files].map(isIn))).includes(true) && `${basename((await argumentsOf(pid))[0]) || "a program"} (${pid})`
    }))
    return found.filter(Boolean)
}

// pid: its parent, of every process.
export const parentsOfAll = async () => new Map(await Promise.all((await readdir("/proc")).filter(name => /^\d+$/.test(name)).map(async name => [Number(name), await parentOf(name)])))

// What was started together with a process, such as a filter that a wrapper puts before Claude Code: a child from its first tenth of a second.
// Claude Code takes longer than that to load, so this is never the work of a session.
const LOADS_FOR = 10 // in hundredths of a second, as the kernel counts
export async function startedWith(pid) {
    const children = [...await parentsOfAll()].filter(([, above]) => above === pid).map(([child]) => child), [start, ...starts] = await Promise.all([pid, ...children].map(startOf))
    return children.filter((_, index) => starts[index] !== null && starts[index] - start < LOADS_FOR)
}

// All processes below one, the nearest first.
export async function childrenOf(pid) {
    const parents = [...await parentsOfAll()], found = [pid]
    for (const parent of found) found.push(...parents.filter(([, above]) => above === parent).map(([child]) => child))
    return found.slice(1)
}
