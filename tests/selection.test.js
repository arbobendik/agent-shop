import assert from "node:assert/strict"
import { test } from "node:test"

const kept = new Map([["selected", '["a","b"]']])
globalThis.sessionStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) }
const { allSelected, keepSelected, onSelected, select, selectMore, toggle, touched } = await import("../page/selection.js")

test("the selection comes back after a reload, and who is gone drops out", () => {
    assert.deepEqual(allSelected(), ["a", "b"])
    let told = 0
    onSelected(() => told++)
    selectMore(["b", "c"])
    toggle("a")
    assert.deepEqual(allSelected(), ["b", "c"])
    select(["c", "b"])
    assert.equal(told, 2, "nothing is said when nothing changed")
    keepSelected(id => id !== "b")
    assert.equal(kept.get("selected"), '["c"]')
})

test("a rectangle takes every box it touches, in whatever direction it was drawn", () => {
    const boxes = new Map([["a", { x: 0, y: 0 }], ["b", { x: 1.15, y: 0 }], ["c", { x: 0, y: 1.3 }]])
    assert.deepEqual(touched(boxes, { x: 0.9, y: 0.5 }, { x: 1.2, y: 0.6 }), ["a", "b"])
    assert.deepEqual(touched(boxes, { x: 1.2, y: 0.6 }, { x: 0.9, y: 0.5 }), ["a", "b"])
    assert.deepEqual(touched(boxes, { x: 0.5, y: 0.5 }, { x: 0.5, y: 2 }), ["a", "c"])
    assert.deepEqual(touched(boxes, { x: 1.05, y: 0 }, { x: 1.1, y: 3 }), [])
})
