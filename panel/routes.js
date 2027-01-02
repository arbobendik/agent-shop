// The panels' part of the service's addresses, in the form of the tables in server/main.js.
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { extname, join } from "node:path"
import { installedExtension, viewFile } from "./extension.js"
import { draftsFile, Memory } from "./memory.js"
import { Panels } from "./panels.js"
import { PORT, SHOP_HOME } from "../server/config.js"
import { wakeInChat } from "../server/messages.js"
import { COMMON_HEADERS, Refusal, sendJson } from "../server/requests.js"
import { allowed, everything, onChange, tell, transcriptOf } from "../server/sessions.js"

// A pasted picture or document goes to the background process in one message.
const LARGEST_MESSAGE = 48 << 20
const PANEL = "([0-9a-f-]{36})"
const FROM_FRAME = ["panel", "frameReady", "state", "draft"]
// What he does with something shown above or beside the chat.
const TILE_ACTIONS = ["answer", "run", "edit", "close"]
const FRAME_FILES = ["frame.js", "frame.css"]
const TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff2": "font/woff2",
}
const NONCE = /script-src 'nonce-([\w+/=-]+)'/
const FRAME_HEADERS = {
    ...COMMON_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `base-uri 'none'; form-action 'none'; frame-ancestors http://127.0.0.1:${PORT}`,
}

const panels = new Panels(tell)
const DRAFTS = new Memory(draftsFile(SHOP_HOME))

function forget(session) {
    panels.tellAll({ type: "deleted", session })
    if (DRAFTS.get(session)) DRAFTS.update(session, undefined)
}

// mode: the permission mode in the view's words, where it is known.
const holderOf = ({ id, pid, kind, state }) => (pid ? { pid, kind, state, mode: transcriptOf(id)?.mode ?? "default" } : null)

export function startPanels() {
    wakeInChat(async what => {
        if (!allowed.chat) return { missing: "writing in chats is switched off" }
        if (!installedExtension()) return { missing: "Claude Code's extension for VSCodium isn't installed" }
        return panels.wake(what)
    })
    onChange(({ type, id, session, sessions }) => {
        if (type === "session") panels.noteHolder(session.id, holderOf(session))
        if (type === "sessions") for (const one of sessions) panels.noteHolder(one.id, holderOf(one))
        if (type === "sessions") panels.allow(allowed.chat)
        if (type === "undelivered") panels.tellAll({ type, session: id })
        if (type === "gone") forget(id)
    })
}

export const renewPanels = () => panels.renewAll()

export const hasPanel = id => Boolean(panels.of(id) || panels.parcels.lines.has(id))
const here = panel => {
    if (!panels.of(panel)) throw new Refusal(404, "This panel isn't open any more.")
    return panel
}
const attribute = value =>
    JSON.stringify(value ?? null)
        .replaceAll("&", "&amp;")
        .replaceAll("'", "&#39;")
        .replaceAll("<", "&lt;")

async function openPanel(request, response, match, { session, folder, near }) {
    // Only for a session on another machine, whose container is to open it (server/main.js).
    if (near !== undefined) throw new Refusal(404, "This session isn't known any more.")
    const place = session ? everything().sessions.find(({ id }) => id === session)?.folder : folder
    if (!place || !existsSync(place)) throw new Refusal(404, "The folder of this session doesn't exist any more.")
    sendJson(response, 200, await panels.open({ session, folder: place }))
}

async function sendFrame(request, response, [, panel]) {
    const { html, view, state, draft } = await panels.of(here(panel)).view(panel)
    const script = `<script nonce="${NONCE.exec(html)[1]}" src="/panel-files/frame.js" data-view='${view}' data-state='${attribute(state)}' data-draft='${attribute(draft)}'></script>`
    response.writeHead(200, FRAME_HEADERS)
    response.end(html.replace("<head>", '<head><link rel="stylesheet" href="/panel-files/frame.css">').replace("<body>", "<body>" + script))
}

async function sendFile(request, response, [, area, name]) {
    const own = FRAME_FILES.includes(name) ? join(import.meta.dirname, name) : null
    const file = area === "panel-files" ? own : viewFile(name)
    const type = TYPES[extname(name)]
    if (!file || !type || !existsSync(file)) throw new Refusal(404, "There is nothing here.")
    response.writeHead(200, { ...COMMON_HEADERS, "content-type": type })
    response.end(await readFile(file))
}

function sendParcel(request, response, [, id]) {
    const line = panels.parcels.fetch(id)
    if (!line) throw new Refusal(404, "This part of the chat isn't there any more.")
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "content-length": line.length })
    response.end(line)
}

export const PANEL_API = [
    ["GET", new RegExp(`^/api/parcels/${PANEL}$`), sendParcel],
    ["GET", /^\/api\/panels$/, (request, response) => sendJson(response, 200, panels.list())],
    ["POST", /^\/api\/panels$/, openPanel, { ids: ({ session, near }) => [near ?? session] }],
    [
        "POST",
        new RegExp(`^/api/panels/${PANEL}/message$`),
        (request, response, [, panel], said) => {
            if (!FROM_FRAME.includes(said.type)) throw new Refusal(400, "A frame can't say this.")
            panels.tell(here(panel), { type: "frame", said })
            sendJson(response, 200, {})
        },
        { largest: LARGEST_MESSAGE },
    ],
    [
        "POST",
        new RegExp(`^/api/panels/${PANEL}/tile$`),
        (request, response, [, panel], { id, action, value }) => {
            if (typeof id !== "string" || !TILE_ACTIONS.includes(action)) throw new Refusal(400, "This can't be done with a tile.")
            panels.tell(here(panel), action === "answer" ? { type: "answer", id, value } : { type: "act", action, id, value })
            sendJson(response, 200, {})
        },
    ],
    [
        "DELETE",
        new RegExp(`^/api/panels/${PANEL}$`),
        (request, response, [, panel]) => {
            panels.tell(here(panel), { type: "close" })
            sendJson(response, 200, {})
        },
    ],
]
export const PANEL_FRAMES = [
    ["GET", new RegExp(`^/panel/${PANEL}$`), sendFrame],
    ["GET", /^\/(panel-files|extension)\/(.+)$/, sendFile],
]
