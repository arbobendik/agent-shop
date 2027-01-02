// Files that he opened from a chat: what each one is, told anew whenever it changes on disk, and its bytes from the
// other port. Agents wrote them, so they come without any rights.
import { randomUUID } from "node:crypto"
import { constants, existsSync, watch } from "node:fs"
import { homedir } from "node:os"
import { access, open, readlink, realpath, stat } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { pipeline } from "node:stream/promises"
import { PORT } from "./config.js"
import { isText, partOf, READ_ONLY, typeOf } from "./file-kind.js"
import { sizeTroubleAt, sizeTroubleIn } from "./measure.js"
import { openEditor, openWith } from "../panel/programs.js"
import { COMMON_HEADERS, Refusal, sendJson } from "./requests.js"
import { viewerOf } from "./viewers.js"

const LARGEST_FILE = 100 << 20
// A whole file of these kinds has this mark near its end; browsers show the rest of a torn one, or nothing, without a word.
const END_MARKS = { "application/pdf": "%%EOF", "image/png": "IEND" }
const TAIL = 1024
const TEXT = "text/plain"
// A program writes a file in many steps: it is looked at when they have stopped for so long.
const QUIET_MS = 150
const MOST_LINKS = 40
const FILE_HEADERS = {
    ...COMMON_HEADERS,
    "content-security-policy": `sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors http://127.0.0.1:${PORT}`,
}
const WHY = { ENOENT: "This file isn't there.", ENOTDIR: "This file isn't there.", ELOOP: "This link leads to itself.", EACCES: "This file may not be read." }

const shown = new Map() // id: the file

// Why a file isn't shown, or undefined.
function objection(path, file) {
    if (file.isDirectory()) return "This is a folder."
    if (!file.isFile()) return "This isn't a regular file, so it isn't opened."
    if (typeOf(path) && file.size === 0) return "This file is empty."
    if (typeOf(path) && file.size > LARGEST_FILE) return `This file is larger than ${LARGEST_FILE >> 20} MB, so it isn't shown.`
}

// Drawn point by point, so that its measurements decide what it costs; an SVG or a PDF is drawn as large as it is shown.
const hasPixels = path => typeOf(path)?.startsWith("image/") && typeOf(path) !== "image/svg+xml"

const lacksItsEnd = async (real, size, mark) => Boolean(mark) && !(await partOf(real, Math.max(0, size - TAIL), TAIL))?.includes(mark)

async function describe(path) {
    const real = await realpath(path), file = await stat(real)
    await access(real, constants.R_OK)
    const error = objection(path, file) ?? (hasPixels(path) ? await sizeTroubleAt(real) ?? undefined : undefined), isTorn = !error && await lacksItsEnd(real, file.size, END_MARKS[typeOf(path)])
    return { real, size: file.size, changed: Math.round(file.mtimeMs), version: `${file.ino}-${file.ctimeMs}-${file.size}`, error, isTorn, kind: typeOf(path) ?? (await isText(path, real) ? TEXT : undefined),
        edits: file.isFile(), viewer: file.isFile() ? await viewerOf(real, file.size) : null }
}

// One file that a page shows. `tell` gets {type: "file", path, id, kind: its type if the page can show it, real, size, version,
// isTorn: its end is missing, edits: VSCodium may open it, program: the name of the one that may show it}, or an `error`, a plain sentence.
export class ShownFile {
    id = randomUUID()
    watchers = []
    constructor(path, tell) {
        // An agent may write a path from his home folder on.
        Object.assign(this, { path, place: path.replace(/^~(?=\/)/, homedir()), tell })
        shown.set(this.id, this)
        this.looking = this.look()
    }
    async look() {
        await this.follow()
        const found = await describe(this.place).then(found => found, ({ code, message }) => ({ error: WHY[code] ?? message }))
        if (!shown.has(this.id)) return
        Object.assign(this, { real: found.real, error: found.error })
        this.tell({ type: "file", path: this.path, id: this.id, kind: typeOf(this.path), ...found, viewer: undefined, program: found.viewer?.name })
    }
    // Every step on the way to the file may be replaced: a folder, a link, what a link leads to. So each folder is watched for the
    // name that leads on, as far as the way goes now, and before that name is looked at.
    async follow() {
        const before = this.watchers, names = this.place.split("/").filter(Boolean)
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

export const isShown = id => shown.has(id)

// SVG is only ever a picture: opened as a page of its own, it would be a document.
export async function sendShownFile(request, response, [, id]) {
    const file = shown.get(id), type = file && typeOf(file.path)
    if (!file || file.error) throw new Refusal(404, file?.error ?? "This file isn't open any more.")
    if (!type) throw new Refusal(404, "This kind of file isn't shown.")
    if (type === "image/svg+xml" && request.headers["sec-fetch-dest"] !== "image") throw new Refusal(403, "This is only shown as a picture.")
    const handle = await open(file.real, READ_ONLY).then(handle => handle, ({ code, message }) => { throw new Refusal(404, WHY[code] ?? message) })
    const now = await handle.stat(), error = objection(file.path, now) ?? (hasPixels(file.path) ? await sizeTroubleIn(handle).then(trouble => trouble, ({ message }) => message) : null)
    if (error) await handle.close()
    if (error) throw new Refusal(404, error)
    response.writeHead(200, { ...FILE_HEADERS, "content-type": type, "content-length": now.size })
    const content = handle.createReadStream({ end: now.size - 1 })
    // The page may stop reading at any time. A file that became shorter meanwhile breaks off; its change is told.
    await pipeline(content, response, { end: false }).then(() => content.bytesRead === now.size ? response.end() : response.destroy(), () => response.destroy())
}

// Only on his click, and only the version he sees: what lies there by now could be something else.
export async function openShownFile(request, response, [, id], { version, editor = false, line }) {
    const file = shown.get(id)
    if (!file) throw new Refusal(404, "This file isn't open any more.")
    const now = await describe(file.place).then(now => now, () => ({}))
    if (now.version !== version) throw new Refusal(409, "This file has changed a moment ago. Look at it again.")
    if (editor ? !now.edits : !now.viewer) throw new Refusal(409, "No program is opened for a file of this kind.")
    const trouble = await (editor ? openEditor(now.real, Number.isInteger(line) && line > 0 ? line : 1) : openWith(now.viewer.entry, now.real))
    if (trouble) throw new Refusal(502, trouble)
    sendJson(response, 200, {})
}

// The words of a text for the page itself, which draws them; nothing of a text is given by the other port.
export async function sendShownText(request, response, [, id]) {
    const file = shown.get(id), { real, kind, size } = file ? await describe(file.place).then(now => now, () => ({})) : {}
    if (kind !== TEXT) throw new Refusal(404, "This text isn't there any more.")
    sendJson(response, 200, { text: new TextDecoder().decode(await partOf(real, 0, size) ?? new Uint8Array()) })
}
