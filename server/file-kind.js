// What a file on disk is, found out without reading it whole: the background process of a chat and the service both ask.
import { constants } from "node:fs"
import { open, stat } from "node:fs/promises"
import { extname } from "node:path"

const TYPES = {
    ".png": "image/png", ".apng": "image/apng", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".pdf": "application/pdf",
}
const LARGEST_TEXT = 5 << 20
const BEGINNING = 8192
// Neither a link put there meanwhile is followed, nor does a pipe make us wait.
export const READ_ONLY = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

// The type under which the page shows a file itself, or undefined.
export const typeOf = path => TYPES[extname(path).toLowerCase()]

// `length` bytes of a file from `start` on, or null when they can't be read.
export async function partOf(real, start, length) {
    const handle = await open(real, READ_ONLY)
    const part = await handle.read(Buffer.alloc(length), 0, length, start).then(({ buffer, bytesRead }) => buffer.subarray(0, bytesRead), () => null)
    await handle.close()
    return part
}

// A text has no zero in its beginning, as VSCodium judges, too.
export async function isText(path, real) {
    const file = await stat(real)
    if (typeOf(path) || !file.isFile() || file.size > LARGEST_TEXT) return false
    return !(await partOf(real, 0, BEGINNING))?.includes(0)
}
