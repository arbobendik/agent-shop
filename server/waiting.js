// What a job waits for: a file somebody writes, an answer of his on the page, or that he calls it off.
import { watch } from "node:fs"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { Refusal } from "./requests.js"
import { onChange, sessionOfId, transcriptOf } from "./sessions.js"
import { openFile } from "./tail.js"

const LONGEST_FILE = 200_000
const SETTLED = 1000 // a file is read when it hasn't changed for this long
const LAST_LOOK = 3000 // after its writer has ended
const SPEAKS_WITHIN = 15 * 60_000 // a large model may think long over its goal prompt
const STOPPED_FOR = 5000 // its process and its transcript are noticed one after the other

const waiting = new Map() // job id: {reject, resolve?, needs?, check?}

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

// {path, text} of a file in the job's folder that a session is to write. Fails when that session ends without it.
export const waitForFile = (job, isIt, writer) => held(job, {}, (resolve, reject) => {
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
    let last = null
    const check = () => {
        if (sessionOfId(writer.id)?.state === "ended") last ??= setTimeout(() => read().then(({ path, text }) => text === null ? reject(new Error(`${writer.name} ended without writing its file.`)) : resolve({ path, text }), reject), LAST_LOOK)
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

// needs says what the page asks him for. check makes the result of an answer, or refuses it, and the question stays open.
export const waitForAnswer = (job, needs, check = answer => answer) => held(job, { needs, check })

export async function giveAnswer(id, needs, answer) {
    const wait = waiting.get(id)
    if (wait?.needs !== needs) throw new Refusal(409, "Nothing like this is asked for now.")
    wait.resolve(await wait.check(answer))
}

export function callOff(id) {
    const wait = waiting.get(id)
    if (!wait) throw new Refusal(409, "This step can't be called off.")
    wait.reject(new CalledOff("Called off."))
}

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
