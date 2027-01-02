import assert from "node:assert/strict"
import { test } from "node:test"

globalThis.document = { querySelector: () => ({ content: "secret" }) }
const { readLines } = await import("../page/stream.js")

test("a line that can't be read or shown costs only itself, and the order stays", async () => {
    const heard = [], said = [], { error } = console
    console.error = (...words) => said.push(words)
    await readLines(new Blob(['{"n":1}\n{"n":', '2}\n{broken\n{"n":3}\n{"n":4}\n']).stream(), ({ n }) => {
        if (n === 3) throw new Error("bad")
        heard.push(n)
    })
    console.error = error
    assert.deepEqual([heard, said.length], [[1, 2, 4], 2])
})
