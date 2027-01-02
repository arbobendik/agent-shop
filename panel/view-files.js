// Files for the frames. Those of the extension have its version in their address, so what stands there never changes: they are the only
// ones that stay in the browser. Its largest script alone is 6 MB, and a chat waits for it.
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { extname } from "node:path"
import { viewFile } from "./extension.js"
import { COMMON_HEADERS, Refusal } from "../server/requests.js"

const TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff2": "font/woff2",
}
const ADDRESS = /^\/extension\/(.+)$/
const LASTING = { "cache-control": "private, max-age=31536000, immutable" }

// The file of the extension at this address if that version is installed here; null without it, undefined for every other address.
export function extensionFileAt(address) {
    const name = address.match(ADDRESS)?.[1], file = name && TYPES[extname(name)] ? viewFile(name) : null
    return file ? existsSync(file) ? file : null : undefined
}
export const lastingFor = address => extensionFileAt(address) === undefined ? {} : LASTING

export async function sendFile(response, file, headers = {}) {
    const type = file && TYPES[extname(file)]
    if (!type || !existsSync(file)) throw new Refusal(404, "There is nothing here.")
    const content = await readFile(file)
    response.writeHead(200, { ...COMMON_HEADERS, ...headers, "content-type": type, "content-length": content.length })
    response.end(content)
}
