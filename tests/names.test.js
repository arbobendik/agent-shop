import assert from "node:assert/strict"
import { test } from "node:test"
import { toldApart } from "../page/names.js"

test("sessions of the same name get the beginning of their id behind it, the others keep theirs", () => {
    const [first, second, third] = ["11111111-a", "22222222-b", "33333333-c"].map((id, index) => ({ id, name: index < 2 ? "C" : "D", state: "ended" }))
    assert.deepEqual(toldApart([first, second, third]).map(({ id, name }) => [id, name]), [["11111111-a", "C (11111111)"], ["22222222-b", "C (22222222)"], ["33333333-c", "D"]])
    assert.deepEqual(toldApart([first, third]), [first, third])
})

test("whoever used a folder, too, is told apart as well, and one without a name stays so", () => {
    const [first] = toldApart([{ id: "11111111-a", name: "C", delete: [{ path: "/a", withOthers: [{ id: "22222222-b", name: "C" }, { id: "44444444-d", name: "E" }] }, { path: "/b" }] }, { id: "22222222-b", name: "C" }, { id: "5", error: "gone" }, { id: "6", error: "gone" }])
    assert.deepEqual(first.delete[0].withOthers.map(({ name }) => name), ["C (22222222)", "E"])
    assert.equal(toldApart([{ id: "5" }, { id: "6" }])[0].name, undefined)
})
