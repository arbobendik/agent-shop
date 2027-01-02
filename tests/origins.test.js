import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
const { framesOf } = await import("../page/box.js")

test("each container has an origin of its own, this machine the one it always had", () => {
    assert.equal(framesOf({}), "http://127.0.0.1:9001")
    assert.equal(framesOf({ frames: null }), "http://127.0.0.1:9001")
    assert.equal(framesOf({ frames: "a1-3f9c2b" }), "http://a1-3f9c2b.localhost:9001")
})
