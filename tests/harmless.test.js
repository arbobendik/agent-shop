import assert from "node:assert/strict"
import { rmSync, symlinkSync } from "node:fs"
import { test } from "node:test"
import { at, ID, living, png, put } from "./world.js"

const { harmIn } = await import("../server/harmless.js"), { sendBackground } = await import("../server/backgrounds.js")
const { sessionOfId } = await import("../server/sessions.js"), { start } = await import("../server/watch.js")
const base64 = content => Buffer.from(content).toString("base64"), percent = content => [...Buffer.from(content)].map(byte => `%${byte.toString(16).padStart(2, "0")}`).join("")
const address = (content, type = "image/png") => `data:${type};base64,${base64(content)}`
const small = address(png(4000, 3000)), large = address(png(30_000, 30_000))
const copies = (levels, times) => `<svg><defs><g id="a0"><path d="M0 0"/></g>${Array.from({ length: levels }, (_, level) => `<g id="a${level + 1}">${`<use xlink:href="#a${level}"/>`.repeat(times)}</g>`).join("")}</defs><use href="#a${levels}"/></svg>`

test("a picture inside a background is measured wherever it stands", () => {
    const svg = inside => `<svg xmlns='http://www.w3.org/2000/svg'><image href='${inside}'/></svg>`
    const places = [url => `<img src="${url}">`, url => `<img src=${url}>`, url => `<style>p{background:url(${url})}</style>`, url => `<p style="background:url( '${url}')">`,
        url => `<svg><image xlink:href='${url}'/></svg>`, url => `<img src="${address(svg(url), "image/svg+xml")}">`, url => `<img src="data:image/svg+xml;utf8,${svg(url)}">`,
        url => `<img src="data:image/svg+xml,${percent(svg(url))}">`, url => `<img src="${url.replace(/(.{70})/g, "$1\n")}">`, url => `<img src="${small}"><img src="${url}">`]
    for (const [index, place] of places.entries()) {
        assert.equal(harmIn(place(small)), null, `place ${index}`)
        assert.match(harmIn(place(large)) ?? "", /30000 × 30000/, `place ${index}`)
    }
    assert.match(harmIn(`<img src="data:image/png,${percent(png(30_000, 30_000))}">`), /30000 × 30000/)
    assert.match(harmIn(`<img src="${address("no picture")}">`), /can't be read/)
    let nested = "<svg/>"
    for (let depth = 0; depth < 8; depth++) nested = `<img src="${address(nested, "image/svg+xml")}">`
    assert.match(harmIn(nested), /too deep/)
})

test("copies of copies are counted, a sheet of signs isn't too much", () => {
    assert.match(harmIn(copies(5, 8)), /more than 10,000 copies/)
    assert.match(harmIn(`<img src="${address(copies(20, 2), "image/svg+xml")}">`), /more than 10,000 copies/)
    assert.equal(harmIn(copies(3, 8)), null)
    assert.equal(harmIn(`<svg><symbol id="s"><path/><path/></symbol></svg>${'<svg><use href="#s"/></svg><br><p>'.repeat(2000)}`), null)
    assert.equal(harmIn(`<svg><g id="x"><use href="#x"/><use href="#none"/></g></svg>`), null)
})

test("what costs nothing passes, and the look takes no time", () => {
    for (const page of ["<p>Test data: 5 of 7, data:x, y</p>", `<style>@font-face{src:url(data:font/woff2;base64,d09GMg)}</style>`, `<svg width="30000" height="30000"></svg><p style="width:9e9px;filter:blur(900px)">`]) assert.equal(harmIn(page), null)
    const started = Date.now()
    for (const page of ['<a "'.repeat(65_000), "<b>".repeat(40_000) + "</i>".repeat(35_000), "<g id=a>".repeat(30_000), "data:;a".repeat(35_000), Array.from({ length: 15_000 }, (_, id) => `<g id=a${id}>`).join("")]) harmIn(page)
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`)
})

test("the box is as without a background, and says why", async () => {
    await living(1, at("claude"))
    await start()
    const session = () => sessionOfId(ID(1)), page = `home/backgrounds/${ID(1)}.html`
    const until = async isSo => {
        for (const end = Date.now() + 8000; !isSo();) {
            assert.ok(Date.now() < end, JSON.stringify([session().background, session().show]))
            await new Promise(resolve => setTimeout(resolve, 20))
        }
    }
    const sent = async () => {
        let body
        await sendBackground(null, { writeHead() {}, end: page => body = page }, [null, ID(1)])
        return body
    }
    put(page, `<p>good</p><img src="${small}">`)
    await until(() => session().background)
    assert.deepEqual(Object.keys(session().background), ["at"])
    assert.ok(session().show.problem === null && (await sent()).includes("good"))
    for (const [content, problem] of [[`<img src="${large}">`, /isn't shown\. This picture has 30000/], ["x".repeat(300_000), /at most 256 KB/], ["<iframe>", /a <link> or a frame/]]) {
        put(page, content)
        await until(() => problem.test(session().show.problem))
        assert.equal(session().background, null)
        await assert.rejects(sent(), { status: 404, message: problem })
    }
    rmSync(at(page))
    await until(() => session().show.problem === null)
    await assert.rejects(sent(), { status: 404, message: /has no background/ })
    symlinkSync("/etc/hostname", at(page))
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.equal(session().background, null)
    setTimeout(process.exit, 500).unref()
})
