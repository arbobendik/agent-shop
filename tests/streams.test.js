import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { test } from "node:test"
import { at, put } from "./world.js"

const { setViews, streamEvents, tellViewers } = await import("../server/streams.js")

// A page: what its stream tells, and what it says of itself.
function page() {
    const told = [], response = Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, write: line => told.push(JSON.parse(line)) })
    streamEvents(null, response)
    const number = told[0].stream
    return { told, close: () => response.emit("close"), show: said => setViews(null, { writeHead() {}, end() {} }, [null, number], said), of: path => told.findLast(event => event.path === path) }
}
const until = async test => {
    for (const end = Date.now() + 5000; !test() && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 20))
    assert.ok(test(), `${test}`)
}

test("a file that can't be shown costs only its own tile", async () => {
    put("a.png", "picture")
    const one = page(), good = at("a.png")
    one.show({ sessions: ["s"], files: ["~root/x.png", "/a\0/y.png", "null/z.png", good] })
    await until(() => one.of(good))
    assert.deepEqual([one.of(good).size, one.of("~root/x.png").error, one.of("/a\0/y.png").error, one.of("null/z.png").error],
        [7, "This isn't a whole path, and the folder it counts from isn't known.", "No file can have this name.", "This isn't a whole path, and the folder it counts from isn't known."])
    tellViewers("s", { type: "user", timestamp: new Date().toISOString(), message: { content: "news" } }, 1)
    assert.equal(one.told.at(-1).entry.text, "news")
    one.close()
})

test("the 61st file says so, and comes when another one is closed", async () => {
    const all = Array.from({ length: 61 }, (_, index) => at(`p${index}.png`)), one = page()
    for (const path of all) put(path.slice(at("").length + 1), "x")
    one.show({ sessions: [], files: all })
    assert.match(one.of(all[60]).error, /Only 60 files can be open at once/)
    one.show({ sessions: [], files: all.slice(1) })
    await until(() => one.of(all[60]).size === 1)
    one.close()
})
