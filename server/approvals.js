// What only the manager may decide in a copy or a swap: the text for the new session, and that this one works. It writes a
// file whose name has a code. The code goes only into the message to it; on the disk lies its hash. And the file counts only
// if the manager's own transcript shows, after that message, that it wrote exactly this with the Write tool.
import { createHash, randomBytes } from "node:crypto"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { saveJob } from "./jobs.js"
import { inTurn } from "./queue.js"
import { transcriptOf } from "./sessions.js"
import { eachLine, openFile, parse } from "./tail.js"

const NAME = /^(approved|confirmed)-([\w-]+)\.md$/
const LOOKS = 10 // The transcript can be a little later than the file.
const PAUSE = 1000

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

// What the last successful Write call to this path wrote, in a transcript from a position and a time on, or null.
export async function writtenTo(path, file, { from, since }) {
    const handle = await openFile(file)
    if (!handle) return null
    const calls = new Map()
    let written = null
    const failure = await inTurn(async () => {
        const { size } = await handle.stat()
        await eachLine(handle, size < from ? 0 : from, size, async line => {
            const entry = await parse(line).then(value => value, () => null), parts = entry?.message?.content
            if (!Array.isArray(parts) || entry.isSidechain || !(Date.parse(entry.timestamp) >= since)) return
            for (const { type, name, id, input, tool_use_id: call, is_error: failed } of parts) {
                if (entry.type === "assistant" && type === "tool_use" && name === "Write" && input?.file_path === path) calls.set(id, input.content)
                if (entry.type === "user" && type === "tool_result" && calls.has(call) && !failed) written = calls.get(call)
            }
        })
    }).then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    return written
}

// Whether the manager itself wrote exactly this text there. No answer in time means no.
export async function isManagers(job, kind, { path, text }) {
    for (let look = 0; look < LOOKS; look++) {
        if (look) await wait(PAUSE)
        const transcript = transcriptOf(job.manager.id)
        if (transcript && await writtenTo(path, transcript.file, job[kind]) === text) return true
    }
    return false
}
