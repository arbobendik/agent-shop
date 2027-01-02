// What a job waits for: a file somebody writes, an answer of his on the page, or that he calls it off.
import { watch } from "node:fs"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { Refusal } from "./requests.js"
import { onChange, sessionOfId, transcriptOf } from "./sessions.js"
import { openFile } from "./tail.js"

const LONGEST_FILE = 200_000
const SETTLED = 1000 // a file is read when it hasn't changed for this long
export const OVER_FOR = 10_000 // a turn is over when nothing goes on for this long; a message can start the next one
const LONGEST_WAIT = 30 * 60_000 // then he is asked, even if the turn still goes on
const SPEAKS_WITHIN = 15 * 60_000 // a large model may think long over its goal prompt
const STOPPED_FOR = 5000 // its process and its transcript are noticed one after the other

const waiting = new Map() // job id: {reject, resolve?, needs?, check?}

export class CalledOff extends Error {}

// Waits until start's resolve or reject is called, he answers, or he calls it off; what comes first counts. start answers a function
// that ends its own watching.
export function held(job, more, start) {
    if (job.calledOff) return Promise.reject(new CalledOff("Called off."))
    const own = { ...more }
    // What settles late finds the job at its next wait already, and that one isn't its own.
    const forget = () => waiting.get(job.id) === own && waiting.delete(job.id)
    let stop = () => {}
    return new Promise((resolve, reject) => {
        const settle = way => value => {
            forget()
            way(value)
        }
        waiting.set(job.id, Object.assign(own, { resolve: settle(resolve), reject: settle(reject) }))
        stop = start?.(own.resolve, own.reject) ?? stop
    }).then(value => ({ value }), error => ({ error })).then(outcome => {
        stop()
        forget()
        if (outcome.error) throw outcome.error
        return outcome.value
    })
}

// A promise of somebody else's, which he can call off meanwhile.
export const waitFor = (job, promise) => held(job, {}, (resolve, reject) => void promise.then(resolve, reject))

// null while the file isn't there, still changes or is empty.
async function readSettled(file) {
    const handle = await openFile(file)
    if (!handle) return null
    const { size, mtimeMs } = await handle.stat()
    const text = size && size <= LONGEST_FILE && Date.now() - mtimeMs > SETTLED ? await handle.readFile("utf8") : null
    await handle.close()
    if (size > LONGEST_FILE) throw new Error(`${file} is larger than ${LONGEST_FILE} bytes.`)
    return text
}

const stateOf = id => sessionOfId(id)?.state ?? "ended"
export const waits = id => stateOf(id) === "waiting"
// How whoever was asked for a file stands now, in words. late: what is said while it is still at work, after the longest wait.
export const standing = ({ id, name }, late = `${name} is at work and can still write it`) =>
    waits(id) ? `${name} waits for an answer itself` : stateOf(id) === "busy" ? late : `${name} ended its turn without writing it`
export const hasTaken = ({ name }) => `${name} hasn't written it for ${LONGEST_WAIT / 60_000} minutes`

// Why a file doesn't come any more, or null while somebody who could write it is at work.
const whyMissing = writers => writers.some(({ id }) => stateOf(id) === "busy") ? null : standing(writers[0])

// {path, text} of a file in the job's folder that a session is to write, or {missing: why not}. writers: {id, name}, the one
// who was asked first; without them nobody is waited for but the file and an answer of his to needs, checked by check.
export const waitForFile = (job, isIt, { writers = [], needs, check: checkAnswer } = {}) => held(job, { needs, check: checkAnswer }, (resolve, reject) => {
    let timer = null
    const read = async () => {
        const name = (await readdir(job.files)).find(isIt), text = name ? await readSettled(join(job.files, name)) : null
        return { name, path: name && join(job.files, name), text }
    }
    const look = () => read().then(({ name, path, text }) => text !== null ? resolve({ path, text }) : name && later(SETTLED), reject)
    const later = time => {
        clearTimeout(timer)
        timer = setTimeout(look, time)
    }
    const watcher = watch(job.files, (_, name) => name && isIt(name) && later(SETTLED))
    const orMissing = why => read().then(({ path, text }) => resolve(text === null ? { missing: why } : { path, text }), reject)
    let over = null
    const check = () => {
        if (writers.length && whyMissing(writers)) over ??= setTimeout(() => orMissing(whyMissing(writers)), OVER_FOR)
        else over = clearTimeout(over) ?? null
    }
    const late = writers.length ? setTimeout(() => orMissing(hasTaken(writers[0])), LONGEST_WAIT) : null
    const stop = onChange(check)
    look()
    check()
    return () => {
        clearTimeout(timer)
        clearTimeout(over)
        clearTimeout(late)
        watcher.close()
        stop()
    }
})

// Until no process holds the session any more.
export const waitForEndOfTurn = (job, id) => held(job, {}, resolve => {
    const look = () => (sessionOfId(id)?.state ?? "ended") === "ended" && resolve()
    const stop = onChange(look)
    look()
    return stop
})

// needs says what the page asks him for. check makes the result of an answer, or refuses it, and the question stays open.
export const waitForAnswer = (job, needs, check = answer => answer) => held(job, { needs, check })

export async function giveAnswer(id, needs, answer) {
    const wait = waiting.get(id)
    if (wait?.needs !== needs) throw new Refusal(409, "Nothing like this is asked for now.")
    const checked = await wait.check(answer)
    if (waiting.get(id) !== wait) throw new Refusal(409, "This was settled a moment ago.")
    wait.resolve(checked)
}

export const stopWaiting = id => waiting.get(id)?.reject(new CalledOff("Called off."))

// Resolves when the new session has answered and hasn't stopped, so that nobody is told of one that never ran.
export const waitForFirstAnswer = (job, id) => held(job, {}, (resolve, reject) => {
    const late = setTimeout(reject, SPEAKS_WITHIN, new Error("The new session gives no answer."))
    let stopped = null
    const look = () => {
        const { trouble } = sessionOfId(id) ?? {}, isStopped = trouble?.kind === "stopped"
        if (isStopped) stopped ??= setTimeout(reject, STOPPED_FOR, new Error(`The new session stopped: ${trouble.text}.`))
        else stopped = clearTimeout(stopped) ?? null
        if (!isStopped && transcriptOf(id)?.model) resolve()
    }
    const stop = onChange(look)
    look()
    return () => {
        clearTimeout(late)
        clearTimeout(stopped)
        stop()
    }
})
