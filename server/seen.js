// The pictures a session has seen, from the entries of its transcript. A picture stays where it is:
// only its place in the file is kept, and it is read from there when a page shows it.
import { constants, open } from "node:fs/promises"
import { PORT } from "./config.js"
import { COMMON_HEADERS, Refusal } from "./requests.js"
import { transcriptOf } from "./sessions.js"
import { parse } from "./tail.js"

export const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]
const PICTURE_HEADERS = { ...COMMON_HEADERS, "content-security-policy": `sandbox; default-src 'none'; frame-ancestors http://127.0.0.1:${PORT}` }

// What tools gave it to look at: in their results, or, like the pages of a PDF, in an entry that Claude Code adds to one.
function picturesIn({ type, isMeta, isSidechain, message }) {
    if (type !== "user" || isSidechain || !Array.isArray(message.content)) return []
    const parts = message.content.flatMap(part => part.type === "tool_result" && Array.isArray(part.content) ? part.content : isMeta ? [part] : [])
    return parts.filter(({ type, source }) => type === "image" && source?.type === "base64" && PICTURES.includes(source.media_type))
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
