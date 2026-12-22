// A session's conversation for reading, page by page from the end. Nothing here touches the session.
import { inTurn } from "./queue.js"
import { Refusal, sendJson } from "./requests.js"
import { transcriptOf } from "./sessions.js"
import { eachLine, openFile, parse } from "./tail.js"

const PAGE = 80
const FIRST_SPAN = 1 << 20
const LONGEST_SPAN = 64 << 20
const LONGEST_TEXT = 100_000
const LONGEST_OUTPUT = 4000
const SYSTEM_SHOWN = ["compact_boundary", "informational", "local_command"]
const [PEER, PEER_NAME, PEER_END] = ["<cross-session-message", ' from-name="', "</cross-session-message>"]

const plain = content => typeof content === "string" ? content
    : (content ?? []).map(part => part.type === "text" ? part.text : `[${part.type}]`).join("\n")

const inputText = input => input?.command ?? input?.file_path ?? input?.pattern ?? input?.url ?? input?.prompt ?? JSON.stringify(input, null, 2)

function said(role, text, more = {}) {
    const limit = role === "result" ? LONGEST_OUTPUT : LONGEST_TEXT
    return { role, text: text.slice(0, limit), ...text.length > limit && { length: text.length }, ...more }
}

// {from, message} of a message that another session sent, or null. Looked for from front to back: a pattern for the whole could be
// made to hold the service up.
function ofPeer(text) {
    const tag = text.indexOf(PEER), name = text.indexOf(PEER_NAME, tag) + PEER_NAME.length, nameEnd = text.indexOf('"', name)
    if (tag < 0 || name < PEER_NAME.length || nameEnd < 0 || text.slice(tag, name).includes(">")) return null
    const start = text.indexOf(">", nameEnd), end = text.indexOf(PEER_END, start)
    return start < 0 || end < 0 ? null : { from: text.slice(name, nameEnd), message: text.slice(start + 1, end) }
}

function fromOutside(text) {
    const { from, message } = ofPeer(text) ?? {}
    return said("user", message?.trim() ?? text, from && { from })
}

function parts(entry) {
    if (entry.type === "attachment" && entry.attachment.type === "queued_command") return [fromOutside(plain(entry.attachment.prompt))]
    if (entry.type === "system" && SYSTEM_SHOWN.includes(entry.subtype)) return [said("system", entry.content ?? "")]
    if (!["user", "assistant"].includes(entry.type)) return []
    const { content } = entry.message
    if (entry.isApiErrorMessage) return [said("system", plain(content), { error: true })]
    // What the program itself puts in, except messages of other sessions, isn't part of the conversation.
    if (entry.isMeta) return ofPeer(plain(content)) ? [fromOutside(plain(content))] : []
    if (typeof content === "string") return [fromOutside(content)]
    return content.map(part => {
        if (part.type === "text") return entry.type === "user" ? fromOutside(part.text) : said("assistant", part.text)
        if (part.type === "thinking") return said("thinking", part.thinking)
        if (part.type === "tool_use") return said("tool", inputText(part.input), { tool: part.name, call: part.id })
        if (part.type === "tool_result") return said("result", plain(part.content), { call: part.tool_use_id, ...part.is_error && { error: true } })
        return said(entry.type, `[${part.type}]`)
    })
}

// What a line of the transcript adds to the conversation; the keys are unique within the session.
export const entriesOf = (entry, at) => entry.isSidechain ? []
    : parts(entry).filter(({ text }) => text.trim()).map((part, index) => ({ key: `${at}.${index}`, at: Date.parse(entry.timestamp), ...part }))

// The last lines before a position that say something, at most PAGE of them: {entries, before}.
async function readPage(handle, before) {
    for (let span = FIRST_SPAN; ; span *= 2) {
        const start = Math.max(0, before - span), lines = []
        let first = null
        await eachLine(handle, start, before, (line, at) => {
            // A line that begins before the start is cut; it belongs to the page before.
            if (start && at === start) return
            first ??= at
            return parse(line).then(entry => entriesOf(entry, at)).then(entries => entries.length && lines.push({ at, entries }), () => {})
        })
        if (lines.length < PAGE && start && span < LONGEST_SPAN) continue
        const page = lines.slice(-PAGE), from = lines.length > PAGE ? page[0].at : start && (first ?? start)
        return { entries: page.flatMap(({ entries }) => entries), before: from || null }
    }
}

export async function sendConversation(request, response, [, id]) {
    const file = transcriptOf(id)?.file, wanted = new URL(request.url, "http://127.0.0.1").searchParams.get("before")
    if (!file) throw new Refusal(404, "This session has no conversation.")
    if (wanted !== null && !/^\d{1,15}$/.test(wanted)) throw new Refusal(400, "\"before\" must be a position.")
    const page = await inTurn(async () => {
        const handle = await openFile(file)
        if (!handle) throw new Refusal(404, "This session has no conversation any more.")
        const { size } = await handle.stat()
        const read = await readPage(handle, Math.min(size, wanted ?? size)).then(page => ({ page }), error => ({ error }))
        await handle.close()
        return read
    })
    if (page.error) throw page.error
    sendJson(response, 200, page.page)
}
