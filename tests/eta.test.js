import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
const { etaWords } = await import("../page/show.js")

const MINUTE = 60_000, HOUR = 60 * MINUTE, NOW = new Date(2026, 11, 22, 23, 25).getTime()
const words = (length, state = "busy") => etaWords({ state, show: { eta: length === null ? null : NOW + length } }, NOW)

test("an ETA is said by the clock, with its day only when that is needed", () => {
    assert.deepEqual(words(20 * MINUTE), { large: "23:45", small: "in 20 min" })
    assert.deepEqual(words(75 * MINUTE), { large: "00:40", small: "in 75 min" })
    assert.deepEqual(words(34 * HOUR), { large: "Thu 09:25", small: "in 34 h" })
    assert.deepEqual(words(10 * 24 * HOUR), { large: "Jan 1 23:25", small: "in 10 days" })
})

test("what is over says for how long; without an ETA, or after the end, that is said quietly", () => {
    assert.deepEqual(words(-12 * MINUTE), { large: "12 min", small: "over", isLate: true })
    assert.deepEqual([words(null), words(-HOUR, "ended")], [{ small: "no ETA" }, { small: "ended" }])
})
