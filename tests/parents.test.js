import assert from "node:assert/strict"
import { test } from "node:test"
import "./world.js"

const { isAbove, readHierarchy, setParent } = await import("../server/hierarchy.js")

test("nobody gets below somebody who is below them, also not in a circle that is there already", () => {
    const managers = { worker: "manager", manager: "boss", boss: null, x: "y", y: "x" }, managerOf = id => managers[id]
    assert.ok(isAbove("boss", "worker", managerOf))
    assert.ok(isAbove("boss", "boss", managerOf))
    assert.ok(!isAbove("worker", "boss", managerOf))
    assert.ok(!isAbove("boss", "x", managerOf))
})

test("the first manager that he sets makes the file", async () => {
    await setParent("worker", "manager")
    assert.deepEqual([...(await readHierarchy()).parents], [["worker", "manager"]])
})
