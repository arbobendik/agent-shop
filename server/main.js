import "./first.js"
import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join } from "node:path"
import { sendBackground } from "./backgrounds.js"
import { sendLists } from "./batch-lists.js"
import { callOffBatch, closeBatch, readBatches, resumeBatches, startBatch, wasStarted } from "./batches.js"
import { sendConversation } from "./conversation.js"
import { FRAMES_PORT, PORT } from "./config.js"
import "./copy.js"
import { sendFixedText, tellFixedText } from "./fixed-texts.js"
import { answerJob, startCopy, startSwap } from "./job-requests.js"
import { callOff, resumeJobs } from "./jobs.js"
import { resumeKept, takeBack } from "./kept.js"
import { sendHisText } from "./messages.js"
import { sendOutcome } from "./outcomes.js"
import { changeParent } from "./parents.js"
import { apiRefusal, COMMON_HEADERS, failureOf, LARGEST_BODY, readBody, Refusal, rightHost, sendJson } from "./requests.js"
import { sendSeenPicture } from "./seen.js"
import { allowed, environment, everything, onChange } from "./sessions.js"
import { openShownFile, sendShownFile, sendShownText } from "./shown-files.js"
import { setViews, streamEvents } from "./streams.js"
import { endIfDoubtful } from "./test-home.js"
import { start } from "./watch.js"
import { startWipe } from "./wipe.js"
import { sendWipeList } from "./wipe-list.js"
import { PANEL_API, PANEL_FRAMES, renewPanels, startPanels } from "../panel/routes.js"

const PAGE = join(import.meta.dirname, "..", "page")
const SECRET = randomBytes(32).toString("base64url")
const SECRET_MARK = "{{SECRET}}"
const PAGE_FILE = /^\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:js|css|html|svg|woff2|png)$/
const TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
}
const PAGE_HEADERS = {
    ...COMMON_HEADERS, "cross-origin-resource-policy": "same-origin", "cross-origin-opener-policy": "same-origin",
    "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: http://127.0.0.1:${FRAMES_PORT}; font-src 'self'; `
        + `connect-src 'self'; frame-src http://127.0.0.1:${FRAMES_PORT}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
}
const readIfThere = file => readFile(file).then(content => content, error => ["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code) ? null : Promise.reject(error))

// [method, path, answer(request, response, match, body), {largest: bytes of the body, needs: the switch that allows it}].
// Everything else is refused.
const API = [
    ["GET", /^\/api\/events$/, streamEvents],
    ["POST", /^\/api\/streams\/(\d+)\/views$/, setViews],
    ["GET", /^\/api\/sessions\/([0-9a-f-]{36})\/transcript$/, sendConversation],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/message$/, sendFixedText, { needs: "buttons" }],
    ["GET", /^\/api\/sessions\/([0-9a-f-]{36})\/message\/([0-9a-f-]{36})$/, tellFixedText],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/say$/, sendHisText, { needs: "chat" }],
    ["DELETE", /^\/api\/sessions\/([0-9a-f-]{36})\/say$/, takeBack, { needs: "chat" }],
    ["GET", /^\/api\/sessions\/([0-9a-f-]{36})\/wipe$/, sendWipeList],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/wipe$/, startWipe, { needs: "buttons" }],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/copy$/, startCopy, { needs: "buttons" }],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/swap$/, startSwap, { needs: "buttons" }],
    ["POST", /^\/api\/sessions\/([0-9a-f-]{36})\/parent$/, changeParent, { needs: "buttons" }],
    ["POST", /^\/api\/batches\/list$/, sendLists],
    ["POST", /^\/api\/batches$/, startBatch, { needs: "buttons" }],
    ["POST", /^\/api\/batches\/([0-9a-f-]{36})\/cancel$/, callOffBatch, { needs: "buttons" }],
    ["DELETE", /^\/api\/batches\/([0-9a-f-]{36})$/, closeBatch],
    ["POST", /^\/api\/jobs\/([0-9a-f-]{36})\/cancel$/, callOff, { needs: "buttons" }],
    ["POST", /^\/api\/jobs\/([0-9a-f-]{36})\/(approve|confirm|list|missing|resend)$/, answerJob, { needs: "buttons" }],
    ["GET", /^\/api\/outcomes\/([0-9a-f-]{36})$/, sendOutcome],
    ["GET", /^\/api\/files\/([0-9a-f-]{36})\/text$/, sendShownText],
    ["POST", /^\/api\/files\/([0-9a-f-]{36})\/open$/, openShownFile, { needs: "chat" }],
    ...PANEL_API,
]
const FRAMES = [
    ["GET", /^\/background\/([0-9a-f-]{36})$/, sendBackground],
    ["GET", /^\/picture\/([0-9a-f-]{36})\/(\d+-\d+)$/, sendSeenPicture],
    ["GET", /^\/file\/([0-9a-f-]{36})$/, sendShownFile],
    ...PANEL_FRAMES,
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
    const [, form, handle, { largest = LARGEST_BODY, needs = null } = {}] = (isApi ? API : FRAMES).find(([method, form]) => method === request.method && form.test(path)) ?? []
    if (!handle) throw new Refusal(404, "There is nothing here.")
    if (needs && !allowed[needs]) throw new Refusal(403, `Read-only for now: "${needs}" isn't switched on in the service's settings.`)
    await handle(request, response, path.match(form), request.method === "POST" ? await readBody(request, largest) : null)
}

function serve(port) {
    createServer((request, response) => answer(request, response, port).catch(error => {
        const failure = failureOf(error)
        if (response.headersSent) return response.destroy()
        sendJson(response, error.status ?? 500, failure)
    })).listen(port, "127.0.0.1")
}

startPanels()
await start(() => endIfDoubtful(environment))
onChange(({ type }) => type === "sessions" && endIfDoubtful(environment))
await renewPanels()
await readBatches()
await resumeJobs(wasStarted)
await resumeBatches()
await resumeKept()
serve(PORT)
serve(FRAMES_PORT)
console.log(`agent-shop: http://127.0.0.1:${PORT}, ${everything().sessions.length} sessions`)
