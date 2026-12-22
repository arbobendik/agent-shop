import assert from "node:assert/strict"
import { test } from "node:test"
import { compare } from "../page/compare.js"

const text = lines => lines.map(([, line]) => line).join("\n")

test("both texts can be read out of the comparison, and only what differs is marked", () => {
    const before = "a\nb\nc\nd\n", after = "a\nB\nc\nd\ne\n"
    const lines = compare(before, after)
    assert.equal(text(lines.filter(([kind]) => kind !== "in")), "a\nb\nc\nd")
    assert.equal(text(lines.filter(([kind]) => kind !== "out")), "a\nB\nc\nd\ne")
    assert.deepEqual(lines.filter(([kind]) => kind !== "same"), [["out", "b"], ["in", "B"], ["in", "e"]])
    assert.deepEqual(compare("", "x"), [["in", "x"]])
})
