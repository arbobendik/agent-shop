import assert from "node:assert/strict"
import { test } from "node:test"

globalThis.document = { querySelector: () => ({ content: "one" }) }
const { hasNewSecret } = await import("../page/stream.js")
const service = answer => globalThis.fetch = async path => answer(path)
const page = secret => () => new Response(`<head>\n<meta name="agent-shop-secret" content="${secret}">\n</head>`)

test("a refused page is loaded again whenever the service has another secret, and only then", async () => {
    service(page("one"))
    assert.equal(await hasNewSecret(), false)
    for (const secret of ["two", "three", "four"]) {
        service(page(secret))
        assert.equal(await hasNewSecret(), true)
    }
    for (const answer of [() => Promise.reject(new TypeError("Failed to fetch")), () => new Response("This address isn't served.", { status: 403 })]) {
        service(answer)
        assert.equal(await hasNewSecret(), false)
    }
})
