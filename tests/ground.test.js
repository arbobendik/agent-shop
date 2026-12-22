import assert from "node:assert/strict"
import { test } from "node:test"
import { keepGround } from "../server/ground.js"

const own = page => page.match(/<body>([^]*)<\/body>/)[1]

test("a body with attributes becomes an element of ours with the same ones", () => {
    const page = keepGround(`<body class="a > b" style='background:#14202b'><p>x</p></body>`)
    assert.equal(own(page), `<agent-body class="a > b" style='background:#14202b'><p>x</p></agent-body>`)
})

test("rules for body follow, words that only contain or show it stay", () => {
    const css = `html,body{margin:0}@media (width>1px){body>p{color:red}}.body,#body,body-x,p{content:"body"}`
    const page = keepGround(`<!doctype html><html lang="en"><head><style>${css}</style></head><body>body</body></html>`)
    assert.match(page, /^<!doctype html><html lang="en"><head>/)
    assert.ok(page.includes(`html,agent-body{margin:0}@media (width>1px){agent-body>p{color:red}}.body,#body,body-x,p{content:"body"}`))
    assert.equal(own(page), "<agent-body>body</agent-body>")
})

test("a page without head and body tags is split where a browser splits it", () => {
    const page = keepGround(`<meta charset=utf-8><title>t</title>\n<style>body{color:red}</style><svg></svg><style>p{}</style>`)
    assert.ok(page.includes("<style>agent-body{color:red}</style></head>"))
    assert.equal(own(page), "<agent-body><svg></svg><style>p{}</style></agent-body>")
})

test("a hostile file of the largest size is done at once", () => {
    for (const piece of ["<body ", "<body '", "<style>", "<!doctype ", "<style>a", "<!--", "<title>", "a", "<html \"'"]) {
        const text = (piece === "a" ? "<style>" : "") + piece.repeat(262144 / piece.length), start = performance.now()
        keepGround(text)
        assert.ok(performance.now() - start < 200, piece)
    }
})
