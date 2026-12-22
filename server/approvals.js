// What only the manager may decide in a copy or a swap: the text for the new session, and that this one works. It writes a
// file whose name has a code. The code goes only into the message to it; on the disk lies its hash. And the file counts only
// if the manager's own transcript shows, after that message, that it wrote exactly this with the Write tool.
import { createHash, randomBytes } from "node:crypto"
import { existsSync, watch } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { saveJob } from "./jobs.js"
import { inTurn } from "./queue.js"
import { onChange, sessionOfId, transcriptOf } from "./sessions.js"
import { eachLine, openFile, parse } from "./tail.js"
import { held, OVER_FOR } from "./waiting.js"

const NAME = /^(approved|confirmed)-([\w-]+)\.md$/

const hashOf = code => createHash("sha256").update(code).digest("hex")

// The path for the manager's file, with a new code. An earlier one doesn't count any more.
export async function newDecision(job, kind) {
    const code = randomBytes(24).toString("base64url"), transcript = transcriptOf(job.manager.id)
    const { size } = transcript ? await stat(transcript.file) : { size: 0 }
    await saveJob(job, { [kind]: { hash: hashOf(code), from: size, since: Date.now() } })
    return join(job.files, `${kind}-${code}.md`)
}

export const isDecision = (job, kind) => name => {
    const [, itsKind, code] = name.match(NAME) ?? []
    return itsKind === kind && hashOf(code) === job[kind]?.hash
}

// Reads on in a transcript from a position and a time on: {written: what the last successful Write call to this path wrote, or
// null, answers: message id: the time of its newest part}.
export function proofReader(path, file, { from, since }) {
    const calls = new Map(), seen = { written: null, answers: new Map() }
    let at = null
    const take = async line => {
        const entry = await parse(line).then(value => value, () => null), parts = entry?.message?.content, time = Date.parse(entry?.timestamp)
        if (!Array.isArray(parts) || entry.isSidechain || !(time >= since)) return
        if (entry.type === "assistant") seen.answers.set(entry.message.id, time)
        for (const { type, name, id, input, tool_use_id: call, is_error: failed } of parts) {
            if (entry.type === "assistant" && type === "tool_use" && name === "Write" && input?.file_path === path) calls.set(id, input.content)
            if (entry.type === "user" && type === "tool_result" && calls.has(call) && !failed) seen.written = calls.get(call)
        }
    }
    return async () => {
        const handle = await openFile(file)
        if (!handle) return seen
        const failure = await inTurn(async () => {
            const { size } = await handle.stat()
            at = await eachLine(handle, size < (at ?? from) ? 0 : at ?? from, size, take)
        }).then(() => null, error => error)
        await handle.close()
        if (failure) throw failure
        return seen
    }
}

// {text} of the manager's file as soon as its transcript shows that it wrote exactly this itself. Claude Code writes the parts of
// a message down when the message is complete, which can be long after the file. {} without needs, when that can't come any
// more: its turn is over, or a second message has begun since the file. With needs the owner is asked meanwhile, and his
// answer counts as well.
export const waitForProof = (job, kind, path, { needs, check: checkAnswer } = {}) => held(job, { needs, check: checkAnswer }, (resolve, reject) => {
    const manager = job.manager.id
    let file = null, read = null, watcher = null, isOver = false, over = null, looking = false, again = false, ended = false
    const follow = () => {
        const now = transcriptOf(manager)?.file ?? null
        if (now === file) return
        watcher?.close()
        file = now
        read = file && proofReader(path, file, job[kind])
        watcher = file && existsSync(file) ? watch(file, () => look()) : null
    }
    const isShown = async () => {
        follow()
        const last = isOver, text = await readFile(path, "utf8").then(text => text, () => null), written = await stat(path).then(({ mtimeMs }) => mtimeMs, () => null)
        const seen = await read?.()
        if (text !== null && text === seen?.written) return resolve({ text })
        const later = written === null ? [] : [...seen?.answers.values() ?? []].filter(time => time > written)
        if (!needs && (last || later.length > 1)) resolve({})
    }
    const look = () => {
        again = looking
        if (looking || ended) return
        looking = true
        isShown().then(() => {
            looking = false
            if (again) look()
        }, reject)
    }
    const check = () => {
        const goesOn = ["busy", "waiting"].includes(sessionOfId(manager)?.state)
        if (goesOn) over = clearTimeout(over) ?? null
        else over ??= setTimeout(() => {
            isOver = true
            look()
        }, OVER_FOR)
        if (file !== (transcriptOf(manager)?.file ?? null)) look()
    }
    const stop = onChange(check)
    look()
    check()
    return () => {
        ended = true
        clearTimeout(over)
        watcher?.close()
        stop()
    }
})
