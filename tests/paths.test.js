import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
globalThis.document = { createElement: tag => ({ tag, set: {}, children: [], setAttribute(name, value) { this.set[name] = value }, append(...more) { this.children.push(...more) } }), createTextNode: text => text }
const { linkedPath, pathFinder, wholePath } = await import("../page/paths.js")
const { formatted, withoutMarks } = await import("../page/text.js")
const withPaths = text => pathFinder()(text)
const found = parts => parts.filter(part => part.tag).map(({ set, children }) => [children.join(""), set["data-path"], set["data-line"]])

test("paths in a text are found, with their line, and the text stays as it was", () => {
    const text = "See /home/x/plot.png, src/a.py:12 and (~/notes/b.md). Also --out=../out/c-1.svg, `d/ä.txt`, /runs/lr=0.1/p.png."
    const parts = withPaths(text)
    assert.equal(parts.map(part => part.tag ? part.children.join("") : part).join(""), text)
    assert.deepEqual(found(parts), [["/home/x/plot.png", "/home/x/plot.png", ""], ["src/a.py:12", "src/a.py", "12"], ["~/notes/b.md", "~/notes/b.md", ""], ["../out/c-1.svg", "../out/c-1.svg", ""], ["d/ä.txt", "d/ä.txt", ""], ["/runs/lr=0.1/p.png", "/runs/lr=0.1/p.png", ""]])
})

test("addresses, fractions, plain words and what the service refuses are none", () => {
    for (const text of ["https://a.b/c/d.png", "http://127.0.0.1:9000/x.js", "and/or", "1/2.5", "a.b", "node.js", "/usr/bin/ls", "~root/x.png", "/a//b.png"]) assert.deepEqual(found(withPaths(text)), [], text)
})

test("a code mark may be a name alone, a link names its aim", () => {
    const one = (button) => button && found([button])[0]
    assert.deepEqual(["plot.png", "a/b.js:3:7", "event.key", "npm test", "/bin/sh x.sh", "~root/x.png"].map(text => one(wholePath(text))), [["plot.png", "plot.png", ""], ["a/b.js:3:7", "a/b.js", "3"], null, null, null, null])
    assert.deepEqual([["it", "my%20dir/p.pdf"], ["it", "file:///x/p.pdf#L4-L9"], ["0", "bar"], ["a", "#part"], ["b", "javascript:alert(1)"], ["c", "~root/x.png"], ["d", "/a\0/y.png"], ["e", "file://host/a.png"]].map(([words, aim]) => one(linkedPath(words, aim))),
        [["it", "my dir/p.pdf", ""], ["it", "/x/p.pdf", "4"], null, null, null, null, null, null])
})

test("an option's path, a mention and a full stop", () => {
    assert.deepEqual(found(withPaths("out=/tmp/x.png @src/a.py: -o=~/b/c.txt. - --")).map(([words]) => words), ["/tmp/x.png", "src/a.py", "~/b/c.txt"])
})

// Each would take seconds to minutes where a pattern begins its search anew at every sign.
test("no text holds the page up", () => {
    const signs = ["=", "=.a/", "[", "[x](", "[x](a", "a/", "a/b.", "~/", ":1", "*a ", "**a*", "`", "# a", "\n|", "https://.", "ab+/", "<command-name>", "<command-args>x</command-name>", "```  ", "ä/", "@a/", "x"]
    for (const sign of signs) {
        const text = sign.repeat(100_000 / sign.length), start = performance.now()
        for (const read of [formatted, withPaths, withoutMarks, wholePath, aim => linkedPath("a", aim)]) read(text)
        assert.ok(performance.now() - start < 1000, `${sign} took ${Math.round(performance.now() - start)} ms`)
    }
})

test("a message has at most 500 links, the rest of it stays text", () => {
    const links = parts => parts.flatMap(part => part.tag ? [...part.set.class === "path" ? [part] : [], ...links(part.children)] : [])
    const parts = formatted("a/b.c d/e.f\n\n".repeat(400))
    assert.equal(links(parts).length, 500)
    assert.equal(parts.flatMap(({ children }) => children).map(part => part.tag ? part.children.join("") : part).join(""), "a/b.c d/e.f".repeat(400))
})
