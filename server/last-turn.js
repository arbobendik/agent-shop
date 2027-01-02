// The last word of a session's transcript on how it is run: read from the end of the file backwards until it is found, because
// what stands further up may be hours old. The live reading (transcript.js) keeps only the newest part of long files.
import { constants, open } from "node:fs/promises"
import { parse } from "./tail.js"

const CHUNK = 1 << 20
const NEWLINE = 10
const MODE_MARKS = ['"permissionMode":', '"type":"auto_mode"'].map(mark => Buffer.from(mark))
const ANSWER_MARK = Buffer.from('"type":"assistant"')
const TIME = /"timestamp":"(\d{4}-[^"]{16,20}Z)"/

// The lines from the last one to the first.
async function* linesFromEnd(handle, start) {
    let position = (await handle.stat()).size, later = []
    while (position > start) {
        const length = Math.min(CHUNK, position - start), chunk = Buffer.alloc(length)
        position -= length
        await handle.read(chunk, 0, length, position)
        let end = length
        for (let at = chunk.lastIndexOf(NEWLINE); at >= 0; at = at > 0 ? chunk.lastIndexOf(NEWLINE, at - 1) : -1) {
            yield Buffer.concat([chunk.subarray(at + 1, end), ...later])
            later = []
            end = at
        }
        later.unshift(chunk.subarray(0, end))
    }
    yield Buffer.concat(later)
}

function modeIn({ type, isSidechain, permissionMode, attachment }) {
    if (isSidechain) return undefined
    if (type === "attachment" && attachment?.type === "auto_mode") return attachment.bypass === true ? "bypassPermissions" : "auto"
    return ["user", "permission-mode"].includes(type) ? permissionMode ?? undefined : undefined
}
function answerIn({ type, isSidechain, message, requestedModel, effort, version, timestamp }) {
    if (type !== "assistant" || isSidechain || !message?.model || message.model === "<synthetic>") return null
    return { model: requestedModel ?? message.model, effort: effort ?? null, version: version ?? null, at: Date.parse(timestamp) || 0 }
}

// {mode: {value, at: when it was said, or null, before: the time of the next entry behind it, or null}, answer: {model, effort,
// version, at}}, each null when the whole file says nothing. A line about the mode that can't be read has the value null.
// Nothing before the byte `from` counts.
export async function lastTurn(file, from = 0) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK), found = { mode: null, answer: null }
    const look = async () => {
        let before = null
        for await (const line of linesFromEnd(handle, from)) {
            const saysMode = !found.mode && MODE_MARKS.some(mark => line.includes(mark)), answers = !found.answer && line.includes(ANSWER_MARK)
            const entry = saysMode || answers ? await parse(line.toString()).then(entry => entry, () => null) : null
            const value = saysMode ? entry ? modeIn(entry) : null : undefined, at = Date.parse(entry?.timestamp) || null
            if (value !== undefined) found.mode = { value, at, before }
            if (answers && entry) found.answer = answerIn(entry)
            if (found.mode && found.answer) return
            // Only an entry without a time of its own needs that of the next one.
            if (!found.mode) before = Date.parse(TIME.exec(line.toString("latin1", 0, 4096))?.[1] ?? TIME.exec(line.toString("latin1", Math.max(0, line.length - 4096)))?.[1]) || before
        }
    }
    const failure = await look().then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    return found
}
