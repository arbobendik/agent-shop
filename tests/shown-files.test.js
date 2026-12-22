import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { after, test } from "node:test"
import { at, png, put } from "./world.js"

const { ShownFile, sendShownFile } = await import("../server/shown-files.js")
const PICTURE = "<svg xmlns='http://www.w3.org/2000/svg'/>"

const server = createServer((request, response) => sendShownFile(request, response, request.url.match(/\/file\/(.+)/))
    .catch(({ status, message }) => response.writeHead(status).end(message)))
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
const open = []
after(() => {
    open.forEach(file => file.close())
    server.closeAllConnections()
    server.close()
})
const fetched = ({ id }, headers) => fetch(`http://127.0.0.1:${server.address().port}/file/${id}`, { headers })

// Opens a file as a page does; `next` waits for what is told next about it.
function shown(name) {
    const told = [], waiting = []
    const file = new ShownFile(at(name), event => waiting.length ? waiting.shift()(event) : told.push(event))
    open.push(file)
    return { file, told, next: () => told.length ? Promise.resolve(told.shift()) : new Promise(resolve => waiting.push(resolve)) }
}
const pause = () => new Promise(resolve => setTimeout(resolve, 400))

test("a picture comes with its exact type and without any rights", async () => {
    const picture = png(4, 3, "picture")
    put("a/one.PNG", picture)
    const { file, next } = shown("a/one.PNG")
    assert.deepEqual([(await next()).size, file.error], [picture.length, undefined])
    const answer = await fetched(file)
    assert.deepEqual([answer.status, Buffer.from(await answer.arrayBuffer())], [200, picture])
    assert.deepEqual(["content-type", "x-content-type-options", "content-security-policy"].map(name => answer.headers.get(name)),
        ["image/png", "nosniff", "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors http://127.0.0.1:9000"])
    file.close()
    assert.equal((await fetched(file)).status, 404)
})

test("a PDF comes as one, for a frame of the page only", async () => {
    put("a/paper.pdf", "%PDF-1.5 half")
    const { file, next } = shown("a/paper.pdf")
    assert.equal((await next()).isTorn, true)
    put("a/paper.pdf", "%PDF-1.5 whole %%EOF")
    assert.equal((await next()).isTorn, false)
    const { headers } = await fetched(file)
    assert.deepEqual([headers.get("content-type"), headers.get("content-security-policy").split("; ").at(-1)], ["application/pdf", "frame-ancestors http://127.0.0.1:9000"])
})

test("SVG is given as a picture only, never as a page", async () => {
    put("a/two.svg", PICTURE)
    const { file, next } = shown("a/two.svg")
    await next()
    assert.equal((await fetched(file)).status, 403)
    assert.equal((await fetched(file, { "sec-fetch-dest": "document" })).status, 403)
})

test("what isn't a picture says why in a sentence, and nothing of it is read", async () => {
    put("a/key.txt", "secret")
    put("a/empty.png", "")
    put("a/huge.png", "x")
    truncateSync(at("a/huge.png"), (100 << 20) + 1)
    mkdirSync(at("a/folder.png"))
    execFileSync("mkfifo", [at("a/pipe.png")])
    symlinkSync("round.png", at("a/round.png"))
    const why = { "empty.png": "This file is empty.", "huge.png": "This file is larger than 100 MB, so it isn't shown.",
        "folder.png": "This is a folder.", "pipe.png": "This isn't a regular file, so it isn't opened.", "round.png": "This link leads to itself.", "none.png": "This file isn't there." }
    for (const [name, sentence] of Object.entries(why)) {
        const { file, next } = shown(`a/${name}`)
        assert.equal((await next()).error, sentence)
        assert.deepEqual([(await fetched(file)).status, file.error], [404, sentence])
    }
    const { file, next } = shown("a/key.txt"), told = await next(), answer = await fetched(file)
    assert.deepEqual([told.kind, told.error, answer.status, (await answer.text()).includes("secret")], ["text/plain", undefined, 404, false])
})

test("a new version is told: written in place, moved over it, or after its folder was made anew", async () => {
    put("b/deep/one.png", "1")
    const one = shown("b/deep/one.png"), first = await one.next()
    put("b/deep/one.png", "22")
    const second = await one.next()
    assert.deepEqual([second.size, second.version === first.version], [2, false])
    put("b/deep/other.png", "333")
    await pause()
    assert.deepEqual(one.told, [])
    renameSync(at("b/deep/other.png"), at("b/deep/one.png"))
    assert.equal((await one.next()).size, 3)
    rmSync(at("b"), { recursive: true })
    assert.equal((await one.next()).error, "This file isn't there.")
    put("b/deep/one.png", "4444")
    assert.equal((await one.next()).size, 4)
})

test("a link shows its true path, and follows when it or its aim changes", async () => {
    put("c/run-1/plot.png", "1")
    const second = png(4, 3, "the second")
    put("c/run-2/plot.png", second)
    symlinkSync("run-1/plot.png", at("c/latest.png"))
    const link = shown("c/latest.png")
    assert.equal((await link.next()).real, at("c/run-1/plot.png"))
    writeFileSync(at("c/run-1/plot.png"), "333")
    assert.equal((await link.next()).size, 3)
    symlinkSync("run-2/plot.png", at("c/new"))
    renameSync(at("c/new"), at("c/latest.png"))
    const now = await link.next()
    assert.deepEqual([now.real, now.size], [at("c/run-2/plot.png"), second.length])
    assert.deepEqual(Buffer.from(await (await fetched(link.file)).arrayBuffer()), second)
})

test("a change anywhere on the way is told: a folder that is a link, a link's aim that comes later, a folder further up", async () => {
    put("e/run-1/x/plot.png", "1")
    put("e/run-2/x/plot.png", "22")
    symlinkSync(at("e/run-1"), at("e/latest"))
    symlinkSync("later/plot.png", at("e/later.png"))
    const byFolder = shown("e/latest/x/plot.png"), later = shown("e/later.png")
    assert.deepEqual([(await byFolder.next()).size, (await later.next()).error], [1, "This file isn't there."])
    put("e/later/plot.png", "333")
    assert.equal((await later.next()).size, 3)
    rmSync(at("e/later.png"))
    assert.equal((await later.next()).error, "This file isn't there.")
    rmSync(at("e/latest"))
    symlinkSync("run-2", at("e/latest"))
    const moved = await byFolder.next()
    assert.deepEqual([moved.real, moved.size], [at("e/run-2/x/plot.png"), 2])
    put("e/new/x/plot.png", "4444")
    renameSync(at("e/run-2"), at("e/old"))
    renameSync(at("e/new"), at("e/run-2"))
    assert.equal((await byFolder.next()).size, 4)
})

test("a file replaced by a link after it was looked at isn't followed", async () => {
    put("d/one.png", "1")
    put("d/secret", "secret")
    const { file, next } = shown("d/one.png")
    await next()
    rmSync(at("d/one.png"))
    symlinkSync("secret", at("d/one.png"))
    const answer = await fetched(file)
    assert.deepEqual([answer.status, (await answer.text()).includes("secret")], [404, false])
})
