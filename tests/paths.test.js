import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
globalThis.document = { createElement: tag => ({ tag, set: {}, children: [], setAttribute(name, value) { this.set[name] = value }, append(...more) { this.children.push(...more) } }), createTextNode: text => text }
const { linkedPath, wholePath, withPaths } = await import("../page/paths.js")
const found = parts => parts.filter(part => part.tag).map(({ set, children }) => [children.join(""), set["data-path"], set["data-line"]])

test("paths in a text are found, with their line, and the text stays as it was", () => {
    const text = "See /home/x/plot.png, src/a.py:12 and (~/notes/b.md). Also --out=../out/c-1.svg, `d/ä.txt`, /runs/lr=0.1/p.png."
    const parts = withPaths(text)
    assert.equal(parts.map(part => part.tag ? part.children.join("") : part).join(""), text)
    assert.deepEqual(found(parts), [["/home/x/plot.png", "/home/x/plot.png", ""], ["src/a.py:12", "src/a.py", "12"], ["~/notes/b.md", "~/notes/b.md", ""], ["../out/c-1.svg", "../out/c-1.svg", ""], ["d/ä.txt", "d/ä.txt", ""], ["/runs/lr=0.1/p.png", "/runs/lr=0.1/p.png", ""]])
})

test("addresses, fractions and plain words are none", () => {
    for (const text of ["https://a.b/c/d.png", "http://127.0.0.1:9000/x.js", "and/or", "1/2.5", "a.b", "node.js", "/usr/bin/ls"]) assert.deepEqual(found(withPaths(text)), [], text)
})

test("a code mark may be a name alone, a link names its aim", () => {
    const one = (button) => button && found([button])[0]
    assert.deepEqual(["plot.png", "a/b.js:3:7", "event.key", "npm test", "/bin/sh x.sh"].map(text => one(wholePath(text))), [["plot.png", "plot.png", ""], ["a/b.js:3:7", "a/b.js", "3"], null, null, null])
    assert.deepEqual([["it", "my%20dir/p.pdf"], ["it", "file:///x/p.pdf#L4-L9"], ["0", "bar"], ["a", "#part"], ["b", "javascript:alert(1)"]].map(([words, aim]) => one(linkedPath(words, aim))),
        [["it", "my dir/p.pdf", ""], ["it", "/x/p.pdf", "4"], null, null, null])
})

test("a long text without a path is looked through in no time", () => {
    const start = performance.now()
    for (const text of ["a/".repeat(50_000), "ab+/".repeat(25_000), "x".repeat(100_000), "a.b=c/".repeat(16_000)]) withPaths(text)
    assert.ok(performance.now() - start < 500)
})
