// What a request must show before anything answers it.
import { timingSafeEqual } from "node:crypto"
import { parse } from "./tail.js"

export const SECRET_HEADER = "x-agent-shop-secret"
export const COMMON_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" }
export const LARGEST_BODY = 1 << 20

export class Refusal extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

// What the page hears of an error. Why the service itself failed stands in its log only. isCut: another machine, or the agent-shop there,
// didn't answer.
const NO_ANSWER = 502
export const cutBy = status => status === NO_ANSWER ? { isCut: true } : {}
export function failureOf(error) {
    if (!(error instanceof Refusal)) console.error(error)
    return { error: error instanceof Refusal ? error.message : "The service failed; its log says why.", ...error.maybe && { maybe: true }, ...cutBy(error.status) }
}

export const rightHost = (request, port) => request.headers.host === `127.0.0.1:${port}`

function sameSecret(given, secret) {
    const a = Buffer.from(given ?? ""), b = Buffer.from(secret)
    return a.length === b.length && timingSafeEqual(a, b)
}

// Answers the reason for refusing a request to /api, or null.
export function apiRefusal(request, port, secret) {
    const { origin } = request.headers
    if (origin !== undefined && origin !== `http://127.0.0.1:${port}`) return "This request comes from another page."
    return sameSecret(request.headers[SECRET_HEADER], secret) ? null : "The secret is missing or wrong; load the page again."
}

export async function readBody(request, largest) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
        size += chunk.length
        if (size > largest) throw new Refusal(413, "The request is too large.")
        chunks.push(chunk)
    }
    if (!size) return {}
    const body = await parse(Buffer.concat(chunks).toString()).then(value => value, () => null)
    if (body === null || typeof body !== "object") throw new Refusal(400, "The request isn't valid JSON.")
    return body
}

export function sendJson(response, status, body) {
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
    response.end(JSON.stringify(body))
}
