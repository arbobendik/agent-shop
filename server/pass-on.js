// Passes a request of the page on to the agent-shop of a container, after everything that this service checks itself.
import { pipeline } from "node:stream/promises"
import { answerWithStatus } from "./outcomes.js"

const JSON_TYPE = { "content-type": "application/json" }
// What an answer can name that later requests are about.
const NAMED = ["job", "batch", "panel", "underway"]

// body: that of the request, if it has been read already. Otherwise it goes on as it comes: a large one wouldn't fit into the memory twice.
export async function passOn(request, response, container, body = request) {
    if (request.method !== "GET") {
        const isRead = body === request ? new Promise(resolve => request.once("end", resolve).once("close", resolve)) : undefined
        return answerWithStatus(response, async () => answerFor(container, await container.askJson(request.method, request.url, body)), isRead)
    }
    const { stream, head, body: answer } = container.request({ ":method": "GET", ":path": request.url })
    stream.end()
    const { ":status": status } = await head ?? container.fails("didn't answer")
    // Only these of its headers: it could set others for the whole origin of this page.
    response.writeHead(status, { ...JSON_TYPE, "x-content-type-options": "nosniff", "cache-control": "no-store" })
    await pipeline(answer, response).catch(() => response.destroy())
}

function answerFor(container, { status, answer }) {
    if (NAMED.some(name => answer[name] !== undefined && !container.claims(answer[name]))) container.fails("gave an answer that can't be right")
    return { status, answer: answer.panel ? { ...answer, url: container.urlOf(answer.panel) } : answer }
}
