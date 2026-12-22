// Reading the end of a large file of lines, one JSON object each, without reading the rest.
import { constants, open } from "node:fs/promises"

const CHUNK = 1 << 20
const LONGEST_TAIL = 16 << 20
const NEWLINE = 10
// Large entries that repeat what others say.
const SKIPPED = ['{"type":"api-request', '{"type":"call-started"', '{"type":"file-history'].map(start => Buffer.from(start))
const TIMESTAMP = Buffer.from('"timestamp":"')
const TIMESTAMP_LENGTH = "2026-01-01T00:00:00.000Z".length

// null when there is no such file. Never waits for the other end of a pipe, and refuses one.
export async function openFile(file) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).then(opened => opened, error => error.code === "ENOENT" ? null : Promise.reject(error))
    if (!handle || (await handle.stat()).isFile()) return handle
    await handle.close()
    throw new Error(`${file} isn't a file`)
}

export const parse = async text => JSON.parse(text)

// One buffer for all files: only one transcript is read at a time, so whoever reads here does it inTurn (queue.js).
const BUFFER = Buffer.allocUnsafeSlow(CHUNK)

async function readAt(handle, position, length) {
    const { bytesRead } = await handle.read(BUFFER, 0, length, position)
    return BUFFER.subarray(0, bytesRead)
}

// Without turning the chunk into a string: this runs over hundreds of megabytes at the start.
function newestTime(chunk) {
    let newest = null
    for (let at = chunk.indexOf(TIMESTAMP); at >= 0; at = chunk.indexOf(TIMESTAMP, at + 1)) {
        const from = at + TIMESTAMP.length, time = Date.parse(chunk.toString("latin1", from, from + TIMESTAMP_LENGTH))
        if (time > newest) newest = time
    }
    return newest
}

// Where to begin so that the window is covered, going back from the end.
export async function findStart(handle, size, window) {
    let start = size, last = null
    while (start > 0 && size - start < LONGEST_TAIL) {
        const length = Math.min(CHUNK, start)
        start -= length
        const newest = newestTime(await readAt(handle, start, length))
        last ??= newest
        if (newest !== null && newest < last - window) break
    }
    return start
}

// Calls take with every complete line from start on and its position; answers the position after the last one.
export async function eachLine(handle, start, end, take) {
    let position = start, rest = Buffer.alloc(0), done = start
    while (position < end) {
        const chunk = await readAt(handle, position, Math.min(CHUNK, end - position))
        if (!chunk.length) break
        position += chunk.length
        let from = 0
        for (let to = chunk.indexOf(NEWLINE); to >= 0; to = chunk.indexOf(NEWLINE, from)) {
            const line = rest.length ? Buffer.concat([rest, chunk.subarray(from, to)]) : chunk.subarray(from, to)
            rest = Buffer.alloc(0)
            const at = done
            from = to + 1
            done = position - chunk.length + from
            if (!SKIPPED.some(start => line.subarray(0, start.length).equals(start))) await take(line.toString(), at)
        }
        rest = Buffer.concat([rest, chunk.subarray(from)])
    }
    return done
}
