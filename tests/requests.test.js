import assert from "node:assert/strict"
import { test } from "node:test"
import { readMembers } from "../server/hierarchy.js"
import { apiRefusal, rightHost } from "../server/requests.js"

const PORT = 4760, SECRET = "a-secret"
const request = headers => ({ headers })

test("only this service's own address is served", () => {
    assert.ok(rightHost(request({ host: "127.0.0.1:4760" }), PORT))
    for (const host of ["localhost:4760", "127.0.0.1:4761", "127.0.0.1", "evil.example:4760", undefined])
        assert.ok(!rightHost(request({ host }), PORT))
})

test("the API needs the secret and, if one is named, the page's origin", () => {
    const good = { "x-agent-shop-secret": SECRET }
    assert.equal(apiRefusal(request(good), PORT, SECRET), null)
    assert.equal(apiRefusal(request({ ...good, origin: "http://127.0.0.1:4760" }), PORT, SECRET), null)
    for (const headers of [
        {}, { "x-agent-shop-secret": "a-secreT" }, { "x-agent-shop-secret": "" },
        { ...good, origin: "http://127.0.0.1:4761" }, { ...good, origin: "null" }, { ...good, origin: "https://evil.example" },
    ]) assert.ok(apiRefusal(request(headers), PORT, SECRET))
})

test("a team file's lines are read, others are left out", () => {
    const id = "01234567-89ab-cdef-0123-456789abcdef"
    assert.deepEqual(readMembers(`agent-shop-1 ${id}\n\n# note\nbroken 1234\n`), [id])
})
