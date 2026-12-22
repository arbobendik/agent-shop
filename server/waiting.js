// What a job waits for: a file somebody writes, an answer of his on the page, or that he calls it off.
import { watch } from "node:fs"
import { stat } from "node:fs/promises"
import { basename, dirname } from "node:path"
import { Refusal } from "./requests.js"
import { onChange, sessionOfId, transcriptOf } from "./sessions.js"
import { openFile } from "./tail.js"

const LONGEST_FILE = 200_000
const SETTLED = 1000 // a file is read when it hasn't changed for this long
const LAST_LOOK = 3000 // after its writer has ended
const SPEAKS_WITHIN = 60_000

const waiting = new Map() // job id: {reject, resolve?, needs?}

export class CalledOff extends Error {}

function held(job, more, start) {
    let stop = () => {}
    return new Promise((resolve, reject) => {
        waiting.set(job.id, { ...more, resolve, reject })
        stop = start?.(resolve, reject) ?? stop
    }).then(value => ({ value }), error => ({ error })).then(outcome => {
        stop()
        waiting.delete(job.id)
        if (outcome.error) throw outcome.error
        return outcome.value
    })
}

// A promise of somebody else's, which he can call off meanwhile.
export const waitFor = (job, promise) => held(job, {}, (resolve, reject) => void promise.then(resolve, reject))

// null while the file isn't there, still changes or is empty where it needs content.
async function readSettled(file, mayBeEmpty) {
    const handle = await openFile(file)
    if (!handle) return null
    const { size, mtimeMs } = await handle.stat()
    const text = (size || mayBeEmpty) && size <= LONGEST_FILE && Date.now() - mtimeMs > SETTLED ? await handle.readFile("utf8") : null
    await handle.close()
    if (size > LONGEST_FILE) throw new Error(`${file} is larger than ${LONGEST_FILE} bytes.`)
    return text
}

// The content of a file that a session is to write. Fails when that session ends without it.
export const waitForFile = (job, file, writer, { mayBeEmpty = false } = {}) => held(job, {}, (resolve, reject) => {
    let timer = null
    const look = () => readSettled(file, mayBeEmpty).then(text => text === null ? stat(file).then(() => later(SETTLED), () => {}) : resolve(text), reject)
    const later = time => {
        clearTimeout(timer)
        timer = setTimeout(look, time)
    }
    const watcher = watch(dirname(file), (_, name) => name === basename(file) && later(SETTLED))
    let last = null
    const check = () => {
        if (sessionOfId(writer.id)?.state === "ended") last ??= setTimeout(() => readSettled(file, mayBeEmpty).then(text => text === null ? reject(new Error(`${writer.name} ended without writing ${basename(file)}.`)) : resolve(text), reject), LAST_LOOK)
        else last = clearTimeout(last) ?? null
    }
    const stop = onChange(({ session }) => session?.id === writer.id && check())
    look()
    check()
    return () => {
        clearTimeout(timer)
        clearTimeout(last)
        watcher.close()
        stop()
    }
})

// needs says what the page asks him for.
export const waitForAnswer = (job, needs) => held(job, { needs })

export function giveAnswer(id, needs, answer) {
    const wait = waiting.get(id)
    if (wait?.needs !== needs) throw new Refusal(409, "Nothing like this is asked for now.")
    wait.resolve(answer)
}

export function callOff(id) {
    const wait = waiting.get(id)
    if (!wait) throw new Refusal(409, "This step can't be called off.")
    wait.reject(new CalledOff("Called off."))
}

// Resolves when the new session has its first answer, so that nobody is told of one that never ran.
export const waitForFirstAnswer = id => new Promise((resolve, reject) => {
    const late = setTimeout(() => {
        stop()
        reject(new Error("The new session gives no answer."))
    }, SPEAKS_WITHIN)
    const look = () => {
        if (!transcriptOf(id)?.model) return
        clearTimeout(late)
        stop()
        resolve()
    }
    const stop = onChange(look)
    look()
})
