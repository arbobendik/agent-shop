// The program that carries a session's folder and records between this machine and another one. The owner names it in settings.json beside
// "connect": COMMAND check|send|fetch|drop SESSION, with one JSON object on its standard input. It starts, ends and unlocks no session.
import { spawn } from "node:child_process"
import { linesOf } from "./lines-of.js"
import { carryOf } from "./machines.js"
import { signal, startOf } from "./processes.js"
import { atMost } from "./queue.js"
import { Refusal } from "./requests.js"
import { parse } from "./tail.js"

const LONGEST_LINE = 1 << 20
const LONGEST_SAID = 500
const CHECKED_WITHIN = 60_000
const ENDS_WITHIN = 10_000

const alone = atMost(1)
const plain = text => String(text).replace(/\p{Cc}/gu, " ").trim().slice(0, LONGEST_SAID)

// what: {session, to: "there" or "here", container, folder, paths}. Answers its last line, or throws with the sentence of it.
// onLine gets every line before that, {text, bytes, of}; onStart a handle {pid, start, stop}. Only a check runs beside another one.
export const carry = (machine, verb, what, more = {}) => verb === "check" ? run(machine, verb, what, more) : alone(() => run(machine, verb, what, more))

async function run(machine, verb, what, { onLine = () => {}, onStart = () => {} }) {
    const command = carryOf(machine)
    if (!command) throw new Refusal(409, `settings.json names no program that carries a session to or from ${machine} ("carry").`)
    const [program, ...given] = command, child = spawn(program, [...given, verb, what.session])
    const over = new Promise(resolve => {
        child.on("error", ({ message }) => resolve({ error: `${program} can't be started: ${message}.` }))
        child.on("close", status => resolve({ status }))
    })
    child.stdin.on("error", () => {})
    child.stderr.setEncoding("utf8").on("data", text => console.error(`${machine}, ${verb}: ${plain(text)}`))
    const stop = () => child.kill("SIGTERM"), timer = verb === "check" ? setTimeout(stop, CHECKED_WITHIN) : null
    // What it does counts from here on, so it is known before it gets to know what to do.
    await onStart({ pid: child.pid, start: child.pid && await startOf(child.pid), stop })
    child.stdin.end(JSON.stringify({ v: 1, ...what }))
    let last = {}
    const read = async () => {
        for await (const line of linesOf(child.stdout, LONGEST_LINE)) {
            last = await parse(line).then(said => said ?? {}, () => ({}))
            if (!last.done && !last.error) await onLine(last)
        }
    }
    const failure = await read().then(() => null, error => error)
    if (failure) stop()
    const { status, error } = await over
    clearTimeout(timer)
    if (last.done === true && status === 0 && !failure) return last
    throw new Error(error ?? (last.error ? plain(last.error) : `The program that carries it ended before it was through (${failure?.message ?? status ?? "stopped"}).`))
}

// One that a service before this one had started is ended first: two at a time would carry the same files.
export async function endCarry({ pid, start } = {}) {
    const isThere = async () => Boolean(pid) && await startOf(pid) === start
    for (const end = Date.now() + ENDS_WITHIN; await isThere();) {
        await signal(pid, Date.now() < end ? "SIGTERM" : "SIGKILL")
        await new Promise(resolve => setTimeout(resolve, 100))
    }
}
