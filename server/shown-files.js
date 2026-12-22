// Files that he opened from a chat: what each one is, told anew whenever it changes on disk, and its bytes from the
// other port. Agents wrote them, so they come without any rights.
import { randomUUID } from "node:crypto"
import { constants, existsSync, watch } from "node:fs"
import { access, open, readlink, realpath, stat } from "node:fs/promises"
import { extname, isAbsolute, join } from "node:path"
import { pipeline } from "node:stream/promises"
import { PORT } from "./config.js"
import { COMMON_HEADERS, Refusal } from "./requests.js"

const TYPES = {
    ".png": "image/png", ".apng": "image/apng", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
}
const LARGEST_FILE = 100 << 20
const PDF_TAIL = 1024
// Neither a link put there meanwhile is followed, nor does a pipe make us wait.
const READ_ONLY = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
// A program writes a file in many steps: it is looked at when they have stopped for so long.
const QUIET_MS = 150
const MOST_LINKS = 40
const FILE_HEADERS = {
    ...COMMON_HEADERS,
    "content-security-policy": `sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors http://127.0.0.1:${PORT}`,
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
    if (file.size > LARGEST_FILE) return `This file is larger than ${LARGEST_FILE >> 20} MB, so it isn't shown.`
}

// Every whole PDF ends with this mark; the browser's viewer stays empty without a word when it can't read one.
async function lacksItsEnd(real, size) {
    const handle = await open(real, READ_ONLY), length = Math.min(size, PDF_TAIL)
    const end = await handle.read(Buffer.alloc(length), 0, length, size - length).then(({ buffer }) => buffer, () => null)
    await handle.close()
    return !end?.includes("%%EOF")
}

async function describe(path) {
    const real = await realpath(path), file = await stat(real)
    await access(real, constants.R_OK)
    const error = objection(path, file), isTorn = !error && typeOf(path) === TYPES[".pdf"] && await lacksItsEnd(real, file.size)
    return { real, size: file.size, version: `${file.ino}-${file.ctimeMs}-${file.size}`, error, isTorn }
}

// One file that a page shows. `tell` gets {type: "file", path, id, real, size, version} or an `error`, a plain sentence.
export class ShownFile {
    id = randomUUID()
    watchers = []
    constructor(path, tell) {
        Object.assign(this, { path, tell })
        shown.set(this.id, this)
        this.looking = this.look()
    }
    async look() {
        await this.follow()
        const found = await describe(this.path).then(found => found, ({ code, message }) => ({ error: WHY[code] ?? message }))
        if (!shown.has(this.id)) return
        Object.assign(this, { real: found.real, error: found.error })
        this.tell({ type: "file", path: this.path, id: this.id, ...found })
    }
    // Every step on the way to the file may be replaced: a folder, a link, what a link leads to. So each folder is watched for the
    // name that leads on, as far as the way goes now, and before that name is looked at.
    async follow() {
        const before = this.watchers, names = this.path.split("/").filter(Boolean)
        this.watchers = []
        for (let folder = "/", links = 0; names.length && links <= MOST_LINKS;) {
            const name = names.shift(), next = join(folder, name)
            if (name !== "..") await this.watch(folder, name)
            const target = name === ".." ? null : await readlink(next).then(target => target, () => null)
            if (target === null && !existsSync(next)) break
            if (target === null) folder = next
            else {
                links++
                names.unshift(...target.split("/").filter(part => part && part !== "."))
                if (isAbsolute(target)) folder = "/"
            }
        }
        before.forEach(watcher => watcher.close())
        if (!shown.has(this.id)) this.close()
    }
    watch(folder, name) {
        const start = async () => this.watchers.push(watch(folder, (_, changed) => changed === name && this.soon()).on("error", error => console.error(`${folder}: ${error.message}`)))
        return start().then(() => {}, error => {
            // The folder went in this moment; in one that he may not read, the file is shown without its changes.
            if (error.code === "ENOENT") this.soon()
            else console.error(`${folder} isn't watched for ${this.path}: ${error.message}`)
        })
    }
    soon() {
        clearTimeout(this.timer)
        if (shown.has(this.id)) this.timer = setTimeout(() => this.looking = this.looking.then(() => this.look()), QUIET_MS)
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
    const handle = await open(file.real, READ_ONLY).then(handle => handle, ({ code, message }) => { throw new Refusal(404, WHY[code] ?? message) })
    const now = await handle.stat(), error = objection(file.path, now)
    if (error) await handle.close()
    if (error) throw new Refusal(404, error)
    response.writeHead(200, { ...FILE_HEADERS, "content-type": type, "content-length": now.size })
    const content = handle.createReadStream({ end: now.size - 1 })
    // The page may stop reading at any time. A file that became shorter meanwhile breaks off; its change is told.
    await pipeline(content, response, { end: false }).then(() => content.bytesRead === now.size ? response.end() : response.destroy(), () => response.destroy())
}
