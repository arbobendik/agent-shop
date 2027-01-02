import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
const { look } = await import("../page/box.js"), { locate, momentOf, setMachines } = await import("../page/machines.js")

const session = more => ({ state: "busy", trouble: null, manager: null, lastActivity: 5, ...more })

test("a session is away with its machine, whatever its last state was, and back with it", () => {
    setMachines([{ name: "harbour", isThere: false, since: 70, trouble: null }, { name: "quay", isThere: true, since: null, trouble: null }])
    const there = locate(session({ machine: "harbour", job: { needs: "confirm" } }))
    assert.deepEqual([there.away, look(there)], [{ since: 70 }, "away"])
    assert.deepEqual([look(locate(session({ machine: "quay" }))), look(locate(session())), look(locate(session({ machine: null })))], ["busy", "busy", "busy"])
    setMachines([{ name: "harbour", isThere: true, since: null, trouble: null }])
    assert.equal(look(locate(there)), "waiting")
})

test("one whose machine isn't in the settings any more is away since it was last active", () => {
    setMachines(undefined)
    assert.deepEqual(locate(session({ machine: "harbour" })).away, { since: 5 })
})

test("a moment has its day only when that isn't today", () => {
    const today = new Date().setHours(2, 57, 0, 0), before = new Date(2020, 0, 2, 2, 57).getTime()
    assert.deepEqual([momentOf(today), momentOf(today, { short: true })], ["02:57", "02:57"])
    assert.deepEqual([momentOf(before), momentOf(before, { short: true })], ["Jan 2, 02:57", "Jan 2"])
})
