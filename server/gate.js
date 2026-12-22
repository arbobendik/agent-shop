// The only way any process of ours starts on a session: never two processes on one.
import { execFile } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { CLAUDE_PROGRAM, SHOP_HOME } from "./config.js"
import { alone, readLock, writeLock } from "./locks.js"
import { startedOn, startOf } from "./processes.js"
import { readHolders } from "./registry.js"

const STARTS = join(SHOP_HOME, "starts")
const run = promisify(execFile)

// The living process on a session other than ours: {pid, kind, name}, or null.
async function heldBy(id, ours) {
    const lock = await readLock(id), registered = (await readHolders()).findLast(holder => holder.id === id && holder.pid !== ours)
    const held = registered ?? [lock, ...await startedOn(id)].find(holder => holder && holder.pid !== ours)
    return held ? { pid: held.pid, kind: held.kind, name: registered?.name ?? null } : null
}

const answer = held => held ? { ok: false, held } : { ok: true }

export const mayStart = id => alone(async () => answer(await heldBy(id, null)))

// Takes the session for a process, by default the calling one, which may then become another program (execve).
export const claim = (id, { pid = process.pid, kind = "panel" } = {}) => alone(async () => {
    const held = await heldBy(id, pid)
    if (!held) await writeLock(id, pid, kind)
    return answer(held)
})

const unitArguments = (unit, folder, environment, files) => [
    "--user", "--quiet", "--collect", "--slice=agents.slice", `--unit=${unit}`, `--working-directory=${folder}`,
    // What the session leaves running in the background outlives it, as when it is started by hand.
    "--property=Type=exec", "--property=KillMode=process", "--property=OOMPolicy=continue",
    `--property=StandardInput=file:${files}.prompt`, `--property=StandardOutput=truncate:${files}.log`, `--property=StandardError=append:${files}.log`,
    ...Object.entries(environment).map(([name, value]) => `--setenv=${name}=${value}`),
]

// Starts a headless process on a session, in a unit of its own that outlives the service: {ok, pid} or {ok: false, held}.
// With resume it goes on with the session, otherwise the session is new. skipsPermissions must be what the session had.
export const startSession = ({ id, folder, model, effort, skipsPermissions, prompt, resume, environment = {}, more = [] }) => alone(async () => {
    const held = await heldBy(id, null)
    if (held) return answer(held)
    const files = join(STARTS, id), unit = `agent-shop-session-${id}-${Date.now()}`
    await mkdir(STARTS, { recursive: true, mode: 0o700 })
    await writeFile(`${files}.prompt`, prompt, { mode: 0o600 })
    await run("systemd-run", [
        ...unitArguments(unit, folder, environment, files), "--", CLAUDE_PROGRAM, "-p", "--model", model, "--effort", effort,
        // The effort in his settings would outrank the option.
        "--settings", JSON.stringify({ env: { CLAUDE_CODE_EFFORT_LEVEL: effort } }),
        ...skipsPermissions ? ["--dangerously-skip-permissions"] : [], ...more, resume ? "--resume" : "--session-id", id,
    ])
    const pid = Number((await run("systemctl", ["--user", "show", "--property=MainPID", "--value", unit])).stdout)
    if (!pid || !await startOf(pid)) throw new Error(`The session's process ended at once; ${files}.log says why.`)
    await writeLock(id, pid, "headless")
    return { ok: true, pid }
})
