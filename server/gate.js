// The only way any process of ours starts on a session: never two processes on one.
import { execFile } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { CLAUDE_PROGRAM, SHOP_HOME } from "./config.js"
import { readEditorSettings } from "./editor.js"
import { alone, readLock, writeLock } from "./locks.js"
import { withMode } from "./modes.js"
import { movedDoubt } from "./moved.js"
import { endSignal } from "./others.js"
import { readIfThere, signal, startedOn, startOf, waitForEnd } from "./processes.js"
import { readHolders, unreadHolders } from "./registry.js"
import { Refusal } from "./requests.js"
import { testDoubt } from "./test-home.js"

const STARTS = join(SHOP_HOME, "starts")
const STREAMING = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
// A headless session doesn't compact by itself before its context is full, and then it ends.
const COMPACT_AT = "700000"
const run = promisify(execFile)

// The living process on a session other than ours: {pid, kind, name}, or null.
async function heldBy(id, ours) {
    const lock = await readLock(id), registered = (await readHolders()).findLast(holder => holder.id === id && holder.pid !== ours)
    const held = registered ?? [lock, ...await startedOn(id)].find(holder => holder && holder.pid !== ours)
    return held ? { pid: held.pid, kind: held.kind, name: registered?.name ?? null } : null
}

const answer = held => held ? { ok: false, held } : { ok: true }

export const mayStart = id => alone(async () => answer(await heldBy(id, null)))

// Takes the session for a process, by default the calling one, which may then become another program (execve). moved: why it is locked.
export const claim = (id, { pid = process.pid, kind = "panel" } = {}) => alone(async () => {
    const moved = await movedDoubt(id)
    if (moved) return { ok: false, moved }
    const held = await heldBy(id, pid)
    if (!held) await writeLock(id, pid, kind)
    return answer(held)
})

// Whether a session runs through the wrapper program of VSCodium's settings. One that we started that way has no sign of
// VSCodium in its transcript.
export const isWrapped = async (id, { fromEditor, ownPrompt }) => !ownPrompt && (fromEditor || await readIfThere(join(STARTS, `${id}.wrapped`)) !== null)

const unitArguments = (unit, folder, environment, files) => [
    "--user", "--quiet", "--collect", "--slice=agents.slice", `--unit=${unit}`, `--working-directory=${folder}`,
    // Nobody but the service has started it, whatever the user's systemd was once told.
    "--property=UnsetEnvironment=CLAUDE_CODE_SESSION_ID",
    // What the session leaves running in the background outlives it, as when it is started by hand.
    "--property=Type=exec", "--property=KillMode=process", "--property=OOMPolicy=continue",
    `--property=StandardInput=file:${files}.prompt`, `--property=StandardOutput=truncate:${files}.log`, `--property=StandardError=append:${files}.log`,
    ...Object.entries(environment).map(([name, value]) => `--setenv=${name}=${value}`),
]

// Starts a headless process on a session, in a unit of its own that outlives the service: {ok, pid} or {ok: false, held}.
// With resume it goes on with the session, otherwise the session is new. mode and wrapped must be what the session had; wrapped:
// started by VSCodium through the wrapper program in his settings; entrypoint: what it called itself, see transcript.js.
export const startSession = ({ id, folder, model, effort, mode, wrapped, prompt, resume, entrypoint = null, environment = {}, settings = {}, more = [] }) => alone(async () => {
    const moved = await movedDoubt(id), held = await heldBy(id, null)
    if (moved) throw new Refusal(409, moved)
    if (held) return answer(held)
    const files = join(STARTS, id), unit = `agent-shop-session-${id}-${Date.now()}`
    await mkdir(STARTS, { recursive: true, mode: 0o700 })
    const editor = wrapped ? await readEditorSettings() : null
    if (wrapped && !editor.wrapper) throw new Error("VSCodium's settings name no wrapper program any more, but this session was started through one.")
    // The wrapper expects lines of JSON, as the extension sends them.
    const line = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] }, parent_tool_use_id: null, session_id: "" })
    await writeFile(`${files}.prompt`, wrapped ? `${line}\n` : prompt, { mode: 0o600 })
    if (wrapped) await writeFile(`${files}.wrapped`, "", { mode: 0o600 })
    const variables = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: COMPACT_AT, CLAUDE_CODE_EFFORT_LEVEL: effort }, given = { ...wrapped ? { ...variables, ...environment, ...editor.environment } : environment, ...entrypoint && { CLAUDE_CODE_ENTRYPOINT: entrypoint } }
    const doubt = testDoubt(given)
    if (doubt) throw new Error(`Nothing is started: ${doubt}`)
    await run("systemd-run", [
        ...unitArguments(unit, folder, given, files),
        "--", ...wrapped ? [editor.wrapper] : [], CLAUDE_PROGRAM, ...withMode(["-p", "--model", model, "--effort", effort,
        // His settings would outrank variables given otherwise. The wrapper has settings of its own and ignores his.
        ...wrapped ? STREAMING : ["--settings", JSON.stringify({ ...settings, env: { ...variables, ...settings.env } })],
        ...more, resume ? "--resume" : "--session-id", id], mode),
    ])
    const pid = Number((await run("systemctl", ["--user", "show", "--property=MainPID", "--value", unit])).stdout)
    if (!pid || !await startOf(pid)) throw new Error(`The session's process ended at once; ${files}.log says why.`)
    await writeLock(id, pid, "headless")
    return { ok: true, pid, log: `${files}.log`, prompt: `${files}.prompt` }
})

const GOES_WITHIN = 5000

// Ends exactly this process of a session and takes the session for the service, so that nobody starts on it any more.
// Refuses when another process, or the same number with another start time, holds it now. move: {begin, take}, called before and after the
// end by a move, which locks the session in its own way; for everybody else a locked one is out of reach.
export const endSession = (id, expected, move = null) => alone(async () => {
    // A job can have been open already when it was locked.
    const moved = move ? null : await movedDoubt(id)
    if (move && (await readLock(id))?.kind === "wipe") throw new Refusal(409, "This session is being deleted.")
    if (moved) throw new Refusal(409, `Nothing is ended or deleted: ${moved}`)
    const holders = (await readHolders()).filter(holder => holder.id === id)
    const others = [...holders, ...await startedOn(id)].filter(({ pid }) => pid !== expected?.pid)
    if (others.length) throw new Error(`Process ${others[0].pid} holds the session now.`)
    const [unread] = await unreadHolders()
    if (unread) throw new Error(`The registry entry of process ${unread} can't be read, so it could hold this session.`)
    await move?.begin()
    if (expected && await startOf(expected.pid) === expected.start) {
        const { over } = waitForEnd(expected.pid)
        await signal(expected.pid, await endSignal(id, expected.pid))
        const late = setTimeout(async () => await startOf(expected.pid) === expected.start && signal(expected.pid, "SIGKILL"), GOES_WITHIN)
        await over
        clearTimeout(late)
    }
    await (move ? move.take() : writeLock(id, process.pid, "wipe"))
})
