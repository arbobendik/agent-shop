// What the kernel says about the processes of this machine.
import { spawn } from "node:child_process"
import { readdir, readFile } from "node:fs/promises"
import { basename } from "node:path"

export const readIfThere = file => readFile(file, "utf8").then(text => text, () => null)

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

export const argumentsOf = async pid => ((await readIfThere(`/proc/${pid}/cmdline`)) ?? "").split("\0")

// The session a start line of Claude Code writes to, or null. A fork only reads the one it resumes.
export function sessionOf(args) {
    if (!args.slice(0, 3).some(part => basename(part) === "claude")) return null
    const end = args.indexOf("--"), options = end < 0 ? args : args.slice(0, end)
    const value = names => options.map((option, index) => names.includes(option) ? options[index + 1]
        : names.includes(option.split("=")[0]) ? option.slice(option.indexOf("=") + 1) : null).find(Boolean) ?? null
    return value(["--session-id"]) ?? (options.includes("--fork-session") ? null : value(["--resume", "-r"]))
}

export const kindOf = args =>
    args.includes("-p") || args.includes("--print") ? "headless" : args.includes("stream-json") ? "editor" : "terminal"

// Processes started on a session, also before they stand in the registry: [{pid, kind}].
export async function startedOn(id) {
    const pids = (await readdir("/proc")).filter(name => /^\d+$/.test(name))
    const found = await Promise.all(pids.map(async pid => ({ pid: Number(pid), args: await argumentsOf(pid) })))
    return found.filter(({ args }) => sessionOf(args) === id).map(({ pid, args }) => ({ pid, kind: kindOf(args) }))
}

// All processes below one, the nearest first.
export async function childrenOf(pid) {
    const parents = await Promise.all((await readdir("/proc")).filter(name => /^\d+$/.test(name)).map(async name => {
        const stat = await readIfThere(`/proc/${name}/stat`)
        return [Number(name), Number(stat?.slice(stat.lastIndexOf(")") + 2).split(" ")[1])]
    }))
    const found = [pid]
    for (const parent of found) found.push(...parents.filter(([, above]) => above === parent).map(([child]) => child))
    return found.slice(1)
}
