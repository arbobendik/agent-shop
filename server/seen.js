// The pictures a session has seen, and what it does just now, from the entries of its transcript. A picture stays where it is:
// only its place in the file is kept, and it is read from there when a page shows it.
import { constants, open } from "node:fs/promises"
import { basename } from "node:path"
import { PORT } from "./config.js"
import { sizeTroubleOf } from "./measure.js"
import { COMMON_HEADERS, Refusal } from "./requests.js"
import { transcriptOf } from "./sessions.js"
import { parse } from "./tail.js"

export const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]
const LONGEST_LINE = 200
const LONGEST_SENTENCE = 2000
const PICTURE_HEADERS = { ...COMMON_HEADERS, "content-security-policy": `sandbox; default-src 'none'; frame-ancestors http://127.0.0.1:${PORT}` }
const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" })

// One line of a text. A copy: a slice would keep the whole text in memory.
export const oneLine = text => Buffer.from(text.replace(/\s+/g, " ").trim().slice(0, LONGEST_LINE)).toString() || null

// What tools gave it to look at: in their results, or, like the pages of a PDF, in an entry that Claude Code adds to one.
function picturesIn({ type, isMeta, isSidechain, message }) {
    if (type !== "user" || isSidechain || !Array.isArray(message.content)) return []
    const parts = message.content.flatMap(part => part.type === "tool_result" && Array.isArray(part.content) ? part.content : isMeta ? [part] : [])
    return parts.filter(({ type, source }) => type === "image" && source?.type === "base64" && PICTURES.includes(source.media_type)
        && typeof source.data === "string" && !sizeTroubleOf(source.data))
}
// The place of the newest picture in an entry of this session that stands at `position` in the file, or null.
export function pictureIn(entry, position, id) {
    const { length } = entry.sessionId === id ? picturesIn(entry) : []
    return length ? { place: `${position}-${length - 1}`, at: Date.parse(entry.timestamp) } : null
}

async function lineAt(file, position) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).then(handle => handle, () => null)
    if (!handle) return ""
    for await (const line of handle.readLines({ start: position })) return line
    return ""
}

// Only the picture the box shows now.
export async function sendSeenPicture(request, response, [, id, place]) {
    const transcript = transcriptOf(id), [position, index] = place.split("-").map(Number)
    if (transcript?.picture?.place !== place) throw new Refusal(404, "This session has seen a newer picture, or none.")
    const entry = await parse(await lineAt(transcript.file, position)).then(entry => entry, () => null)
    const picture = entry?.sessionId === id && picturesIn(entry)[index]
    if (!picture) throw new Refusal(404, "This picture isn't in the conversation any more.")
    const content = Buffer.from(picture.source.data, "base64")
    response.writeHead(200, { ...PICTURE_HEADERS, "content-type": picture.source.media_type, "content-length": content.length })
    response.end(content)
}

// A tool call in few words: the session's own, or the tool's name and what it works on. null when only the name is known.
export function callText(tool, input) {
    // Every tool names its input as it likes; only texts count.
    const said = name => typeof input?.[name] === "string" && input[name].trim() ? input[name] : null
    const file = said("file_path") ?? said("notebook_path"), about = file ? basename(file) : said("pattern") ?? said("query") ?? said("url") ?? said("skill")
    const name = tool.replace(/^mcp__(.+?)__/, "$1: ")
    return said("description") ? oneLine(input.description) : about || name !== tool ? oneLine([name, about].filter(Boolean).join(" ")) : null
}

// The last sentence of what it said, without the signs of Markdown; code and tables are no sentences.
export function lastSentence(text) {
    const lines = text.replace(/^```[^]*?(?:^```|$(?![^]))/gm, "").split("\n").filter(line => /\p{L}/u.test(line) && !/^\s*\|/.test(line))
    const plain = (lines.at(-1) ?? "").slice(-LONGEST_SENTENCE).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#+|[-*+>]|\d+\.)\s+/, "").replace(/\*\*|__|`/g, "")
    return oneLine([...SENTENCES.segment(plain.trim())].at(-1)?.segment ?? "")
}
