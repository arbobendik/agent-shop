// Passes a request of the page on to the agent-shop of a container, after everything that this service checks itself.
import { pipeline } from "node:stream/promises"
import { noteClick } from "./clicks-there.js"
import { PORT } from "./config.js"
import { agreedTo, withHere } from "./here-too.js"
import { answerWithStatus } from "./outcomes.js"
import { COMMON_HEADERS, LARGEST_BODY, readBody, Refusal } from "./requests.js"
import { extensionFileAt, lastingFor, sendFile } from "../panel/view-files.js"

const JSON_TYPE = { "content-type": "application/json" }
// These come from the container; it could do more with others, such as setting cookies for all of them.
const FRAME_HEADERS = ["content-type", "content-length"]
// What an answer can name that later requests are about.
const NAMED = ["job", "batch", "panel", "underway"]
// The lists of what a deletion takes, of one session and of several.
const LIST = /^\/api\/(?:sessions\/[0-9a-f-]{36}\/wipe|batches\/list)$/
// What he agrees to by it has to be known here, too. Refused because something has changed there, it brings the new list.
const AGREES = /^\/api\/sessions\/[0-9a-f-]{36}\/(?:wipe|swap)$/

// body: that of the request, if it has been read already. Otherwise it goes on as it comes: a large one wouldn't fit into the memory twice.
export async function passOn(request, response, container, body = request) {
    if (request.method === "GET" && LIST.test(request.url)) return answerWithStatus(response, () => askThere(container, "GET", request.url))
    if (request.method === "POST" && body === request && AGREES.test(request.url)) return passOn(request, response, container, await readBody(request, LARGEST_BODY))
    if (request.method !== "GET") {
        const isRead = body === request ? new Promise(resolve => request.once("end", resolve).once("close", resolve)) : undefined
        return answerWithStatus(response, async () => answerFor(container, await askThere(container, request.method, request.url, body)), isRead)
    }
    const { stream, head, body: answer } = container.request({ ":method": "GET", ":path": request.url })
    stream.end()
    const { ":status": status } = await head ?? container.fails("didn't answer")
    // Only these of its headers: it could set others for the whole origin of this page.
    response.writeHead(status, { ...JSON_TYPE, "x-content-type-options": "nosniff", "cache-control": "no-store" })
    await pipeline(answer, response).catch(() => response.destroy())
}

// body: an object or a request. A click that deletes, copies or swaps is remembered here, see clicks-there.js.
export async function askThere(container, method, path, body) {
    const click = method === "POST" ? await agreedTo(container, path.split("?")[0], body) : { body }
    const settle = method === "POST" ? await noteClick(container, path.split("?")[0], body, Date.now(), click.here) : () => {}
    const { status, answer, error } = await container.askJson(method, path, click.body).then(said => said, error => ({ error }))
    if (error ? !error.maybe : status >= 400) await settle(null)
    else if (!error) await settle(answer)
    if (error) throw error
    return { status, answer: status === 200 && LIST.test(path) || status === 409 && AGREES.test(path) ? await withHere(container, answer) : answer }
}

function answerFor(container, { status, answer }) {
    if (NAMED.some(name => answer[name] !== undefined && !container.claims(answer[name]))) container.fails("gave an answer that can't be right")
    return { status, answer: answer.panel ? { ...answer, url: container.urlOf(answer.panel) } : answer }
}

// A file that broke off looks like one that ended, and would stay in the browser as the whole one.
async function* wholeOf(body, length) {
    let count = 0
    for await (const piece of body) {
        count += piece.length
        if (count > length) break
        yield piece
    }
    if (count !== length) throw new Error(`The answer has ${count} bytes and not ${length}.`)
}

// Whatever belongs to a frame: its page, its files, a background, a picture. All of it comes from the container and has an origin of its
// own, NAME.localhost, which can't reach into this page or into other frames.
export async function passFrame(request, response, container) {
    // A worker would stay in his browser, also when the container is gone.
    if (request.method !== "GET" || request.headers["service-worker"]) throw new Refusal(403, "This isn't given to a frame.")
    const file = extensionFileAt(request.url), ancestors = `frame-ancestors http://127.0.0.1:${PORT}`
    // The same version is here: nothing has to come over the connection.
    if (file) return sendFile(response, file, { ...lastingFor(request.url), "content-security-policy": ancestors })
    const { stream, head, body } = container.request({ ":method": "GET", ":path": request.url, "x-port": "9001", "sec-fetch-dest": request.headers["sec-fetch-dest"] ?? "empty" })
    stream.end()
    const headers = await head ?? container.fails("didn't answer")
    const rules = (headers["content-security-policy"] ?? "").split(";").filter(rule => rule.trim() && !/^\s*frame-ancestors\b/i.test(rule))
    const length = headers["content-length"]
    response.writeHead(headers[":status"], {
        ...COMMON_HEADERS, ...Object.fromEntries(FRAME_HEADERS.filter(name => headers[name]).map(name => [name, headers[name]])),
        ...headers[":status"] === 200 && length && lastingFor(request.url), "content-security-policy": [...rules, ancestors].join(";"),
    })
    await pipeline(length ? wholeOf(body, Number(length)) : body, response).catch(() => response.destroy())
}
