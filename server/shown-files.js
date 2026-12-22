// Files that he opened from a chat: what each one is, told anew whenever it changes on disk, and its bytes from the
// other port. Agents wrote them, so they come without any rights.
import { randomUUID } from "node:crypto"
import { constants, existsSync, watch } from "node:fs"
import { access, open, realpath, stat } from "node:fs/promises"
import { basename, dirname, extname } from "node:path"
import { pipeline } from "node:stream/promises"
import { COMMON_HEADERS, Refusal } from "./requests.js"

const TYPES = {
    ".png": "image/png", ".apng": "image/apng", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml",
}
const LARGEST_PICTURE = 100 << 20
// A program writes a file in many steps: it is looked at when they have stopped for so long.
const QUIET_MS = 150
const FILE_HEADERS = {
    ...COMMON_HEADERS,
    "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
}
const WHY = { ENOENT: "This file isn't there.", ENOTDIR: "This file isn't there.", ELOOP: "This link leads to itself.", EACCES: "This file may not be read." }

const shown = new Map() // id: the file

const typeOf = path => TYPES[extname(path).toLowerCase()]

// Why a file isn't shown, or undefined.
function objection(path, file) {
    if (!typeOf(path)) return "This kind of file can't be shown."
    if (file.isDirectory()) return "This is a folder."
    if (!file.isFile()) return "This isn't a regular file, so it isn't opened."
    if (file.size === 0) return "This file is empty."
    if (file.size > LARGEST_PICTURE) return `This picture is larger than ${LARGEST_PICTURE >> 20} MB, so it isn't shown.`
}

async function describe(path, real) {
    const file = await stat(real)
    await access(real, constants.R_OK)
    return { real, size: file.size, version: `${file.ino}-${file.ctimeMs}-${file.size}`, error: objection(path, file) }
}

// The deepest folder on the way to a path that is there, and the name in it that leads on.
function wayTo(path) {
    let [folder, name] = [dirname(path), basename(path)]
    while (!existsSync(folder)) [folder, name] = [dirname(folder), basename(folder)]
    return [folder, name]
}

// One file that a page shows. `tell` gets {type: "file", path, id, real, size, version} or an `error`, a plain sentence.
export class ShownFile {
    id = randomUUID()
    watchers = []
    constructor(path, tell) {
        Object.assign(this, { path, real: path, tell })
        shown.set(this.id, this)
        this.look()
    }
    async look() {
        this.real = await realpath(this.path).then(real => real, () => this.real)
        if (!shown.has(this.id)) return
        this.follow()
        const found = await describe(this.path, this.real).then(found => found, ({ code, message }) => ({ error: WHY[code] ?? message }))
        if (!shown.has(this.id)) return
        this.error = found.error
        this.tell({ type: "file", path: this.path, id: this.id, ...found })
    }
    // Both the link and what it leads to: each may be replaced.
    follow() {
        this.watchers.forEach(watcher => watcher.close())
        this.watchers = []
        for (const path of new Set([this.path, this.real])) this.watch(...wayTo(path)).then(null, error => {
            // The folder went in this moment; in one that he may not read, the file is shown without its changes.
            if (error.code === "ENOENT") this.soon()
            else console.error(`${path} isn't watched: ${error.message}`)
        })
    }
    async watch(folder, name) {
        // A folder tells its own end under its own name.
        const watcher = watch(folder, (_, changed) => [name, basename(folder)].includes(changed) && this.soon())
        watcher.on("error", error => console.error(`${folder}: ${error.message}`))
        this.watchers.push(watcher)
    }
    soon() {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.look(), QUIET_MS)
    }
    close() {
        shown.delete(this.id)
        clearTimeout(this.timer)
        this.watchers.forEach(watcher => watcher.close())
    }
}

// SVG is only ever a picture: opened as a page of its own, it would be a document.
export async function sendShownFile(request, response, [, id]) {
    const file = shown.get(id), type = file && typeOf(file.path)
    if (!file || file.error) throw new Refusal(404, file?.error ?? "This file isn't open any more.")
    if (type === TYPES[".svg"] && request.headers["sec-fetch-dest"] !== "image") throw new Refusal(403, "This is only shown as a picture.")
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(file.real, flags).then(handle => handle, ({ code, message }) => { throw new Refusal(404, WHY[code] ?? message) })
    const now = await handle.stat(), error = objection(file.path, now)
    if (error) await handle.close()
    if (error) throw new Refusal(404, error)
    response.writeHead(200, { ...FILE_HEADERS, "content-type": type, "content-length": now.size })
    const content = handle.createReadStream({ end: now.size - 1 })
    // The page may stop reading at any time. A file that became shorter meanwhile breaks off; its change is told.
    await pipeline(content, response, { end: false }).then(() => content.bytesRead === now.size ? response.end() : response.destroy(), () => response.destroy())
}
