// ~/.claude/history.jsonl: every prompt typed in any session. Others append to it at any moment, so the lines of one
// session are written over in place, each by an empty entry of the same length, and nothing else moves.
import { constants, open } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { inTurn } from "./queue.js"
import { eachLine, parse } from "./tail.js"

export const HISTORY = join(CLAUDE_HOME, "history.jsonl")
const EMPTY = Buffer.from('{"display":"","pastedContents":{},"timestamp":0,"project":"","sessionId":""}')

const ifThere = promise => promise.then(value => value, error => error.code === "ENOENT" ? null : Promise.reject(error))

// [{at, length, pasted: names in paste-cache}] of a session, and the pasted texts that others name, too. gone: sessions that count as
// deleted already.
export async function historyOf(id, file = HISTORY, gone = []) {
    const handle = await ifThere(open(file, constants.O_RDONLY | constants.O_NOFOLLOW))
    if (!handle) return { lines: [], shared: new Set() }
    const lines = [], shared = new Set()
    // Nobody knows whose a line is that can't be read, or that is being written now: what it names is somebody else's.
    const foreign = text => [...text.matchAll(/"contentHash":"([^"]*)"/g)].forEach(([, name]) => shared.add(name))
    const failure = await inTurn(async () => {
        const { size } = await handle.stat()
        const end = await eachLine(handle, 0, size, async (line, at) => {
            const entry = await parse(line).then(value => value, () => null)
            if (!entry) return foreign(line)
            const pasted = Object.values(entry.pastedContents ?? {}).map(({ contentHash }) => contentHash).filter(Boolean)
            if (entry.sessionId === id) lines.push({ at, length: Buffer.byteLength(line), pasted })
            else if (!gone.includes(entry.sessionId)) pasted.forEach(name => shared.add(name))
        })
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(size - end), 0, size - end, end)
        foreign(buffer.toString("utf8", 0, bytesRead))
    }).then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    return { lines, shared }
}

// Position and content are checked directly before each line is written.
export async function eraseHistory(id, file = HISTORY) {
    const { lines } = await historyOf(id, file)
    if (!lines.length) return
    const handle = await open(file, constants.O_RDWR | constants.O_NOFOLLOW)
    const failure = await (async () => {
        for (const { at, length } of lines) {
            const { buffer } = await handle.read(Buffer.alloc(length + 1), 0, length + 1, at)
            const entry = await parse(buffer.toString()).then(value => value, () => null)
            if (entry?.sessionId !== id || buffer[length] !== 10 || length < EMPTY.length) throw new Error("history.jsonl changed meanwhile")
            await handle.write(Buffer.concat([EMPTY, Buffer.alloc(length - EMPTY.length, " ")]), 0, length, at)
        }
    })().then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
}
