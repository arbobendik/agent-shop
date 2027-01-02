// Which folder may be written to from another machine: exactly those that left from here.
import assert from "node:assert/strict"
import { test } from "node:test"
import { at, ID, put } from "./world.js"

const { forgetLeft, noteLeft, sentWith } = await import("../server/left.js"), { noteAllLeft, setMoved } = await import("../server/moved.js")
const place = (folder, more) => ({ machine: "harbour", container: "a1", folder: at(folder), ...more })

test("a folder counts from the moment in which its session is away until its container is gone, also one from before this was kept", async () => {
    await setMoved(ID(1), "leaving", place("one"))
    assert.equal(await sentWith(place("one")), null)
    await setMoved(ID(1), "away", place("one"))
    put(`home/moved/${ID(2)}`, JSON.stringify({ state: "away", ...place("two", { container: "a2" }) }))
    put(`home/moved/${ID(3)}`, JSON.stringify({ state: "arriving", ...place("three") }))
    await noteAllLeft()
    await Promise.all([noteLeft(place("four", { sent: ID(4) })), noteLeft(place("four", { sent: ID(5) })), noteLeft(place("five", { container: "a2", sent: ID(6) }))])
    const all = () => Promise.all([place("one"), place("two", { container: "a2" }), place("three"), place("four"), place("five", { container: "a2" }), place("one", { machine: "lake" }), place("one/in"), place("."), place("one", { folder: null })].map(sentWith))
    assert.deepEqual(await all(), [ID(1), ID(2), null, ID(5), ID(6), null, null, null, null])
    await forgetLeft("harbour", "a1")
    assert.deepEqual(await all(), [null, ID(2), null, null, ID(6), null, null, null, null])
})
