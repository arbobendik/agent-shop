// AGENT_SHOP_HOME/locks/ID says which process of ours holds a session: "PID START KIND". It counts for as long as
// that process lives, so nobody has to give it back, and a later process with the same number doesn't inherit it.
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { startOf } from "./processes.js"

const LOCKS = join(SHOP_HOME, "locks")

export async function readLock(id) {
    const text = await readFile(join(LOCKS, id), "utf8").then(text => text, () => "")
    const [pid, start, kind] = text.trim().split(" ")
    return start && await startOf(pid) === start ? { pid: Number(pid), kind } : null
}

export const writeLock = async (id, pid, kind) => writeFile(join(LOCKS, id), `${pid} ${await startOf(pid)} ${kind}\n`)

// Runs the job while no other process of ours, in the service or not, is inside. The kernel lets go if we die.
export async function alone(job) {
    await mkdir(LOCKS, { recursive: true, mode: 0o700 })
    const holder = spawn("flock", [join(LOCKS, "gate"), "sh", "-c", "echo; exec cat"], { stdio: ["pipe", "pipe", "inherit"] })
    const ended = new Promise(resolve => holder.once("close", resolve))
    await new Promise((resolve, reject) => {
        holder.stdout.once("data", resolve)
        holder.once("close", () => reject(new Error("The gate's lock can't be taken.")))
    })
    const outcome = await job().then(value => ({ value }), error => ({ error }))
    holder.stdin.end()
    await ended
    if (outcome.error) throw outcome.error
    return outcome.value
}
