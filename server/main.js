import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join } from "node:path"
import { sendBackground } from "./backgrounds.js"
import { FRAMES_PORT, PORT } from "./config.js"
import { apiRefusal, COMMON_HEADERS, readBody, Refusal, rightHost, sendJson } from "./requests.js"
import { everything, onChange } from "./sessions.js"
import { start } from "./watch.js"

const PAGE = join(import.meta.dirname, "..", "page")
const SECRET = randomBytes(32).toString("base64url")
const SECRET_MARK = "{{SECRET}}"
const LARGEST_BACKLOG = 16 << 20
const PAGE_FILE = /^\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:js|css|html|svg|woff2|png)$/
const TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
}
const PAGE_HEADERS = {
    ...COMMON_HEADERS, "cross-origin-resource-policy": "same-origin", "cross-origin-opener-policy": "same-origin",
    "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; `
        + `connect-src 'self'; frame-src http://127.0.0.1:${FRAMES_PORT}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
}
const readIfThere = file => readFile(file).then(content => content, error => ["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code) ? null : Promise.reject(error))

function streamEvents(request, response) {
    response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" })
    const send = message => {
        // A page that stopped reading must not fill the memory; it connects again.
        if (response.writableLength > LARGEST_BACKLOG) return response.destroy()
        response.write(JSON.stringify(message) + "\n")
    }
    send(everything())
    const stop = onChange(send)
    response.on("close", stop)
}

// [method, path, answer(request, response, match, body)]. Everything else is refused.
const API = [
    ["GET", /^\/api\/events$/, streamEvents],
]
const FRAMES = [
    ["GET", /^\/background\/([0-9a-f-]{36})$/, sendBackground],
]

async function sendPageFile(request, response) {
    const path = request.url === "/" ? "/index.html" : request.url.split("?")[0]
    const content = request.method === "GET" && PAGE_FILE.test(path) ? await readIfThere(join(PAGE, path)) : null
    if (!content) throw new Refusal(404, "There is nothing here.")
    response.writeHead(200, { ...PAGE_HEADERS, "content-type": TYPES[extname(path)] })
    response.end(path === "/index.html" ? content.toString().replace(SECRET_MARK, SECRET) : content)
}

async function answer(request, response, port) {
    if (!rightHost(request, port)) throw new Refusal(403, "This address isn't served.")
    const isApi = port === PORT && request.url.startsWith("/api/")
    if (port === PORT && !isApi) return sendPageFile(request, response)
    const refusal = isApi ? apiRefusal(request, PORT, SECRET) : null
    if (refusal) throw new Refusal(403, refusal)
    const path = request.url.split("?")[0]
    const [, form, handle] = (isApi ? API : FRAMES).find(([method, form]) => method === request.method && form.test(path)) ?? []
    if (!handle) throw new Refusal(404, "There is nothing here.")
    await handle(request, response, path.match(form), request.method === "POST" ? await readBody(request) : null)
}

function serve(port) {
    createServer((request, response) => answer(request, response, port).catch(error => {
        if (!(error instanceof Refusal)) console.error(error)
        if (response.headersSent) return response.destroy()
        sendJson(response, error.status ?? 500, { error: error instanceof Refusal ? error.message : "The service failed; its log says why." })
    })).listen(port, "127.0.0.1")
}

await start()
serve(PORT)
serve(FRAMES_PORT)
console.log(`agent-shop: http://127.0.0.1:${PORT}, ${everything().sessions.length} sessions`)
