import assert from "node:assert/strict"
import { test } from "node:test"
import { sendTogether } from "../page/together.js"

test("what a frame says while a request is under way goes together in the next one, in its order, and a large one goes alone", async () => {
    const sent = [], heard = [], answers = []
    const say = sendTogether(all => new Promise(resolve => sent.push(all) && answers.push(resolve)), (those, answer) => heard.push([those.map(({ typed }) => typed), answer]))
    const answered = async answer => {
        answers.shift()(answer)
        await new Promise(setImmediate)
    }, large = "x".repeat(300_000)
    for (const data of ["a", "b", "c", large, "d"]) say({ data, typed: data.slice(0, 1) })
    assert.deepEqual(sent, [["a"]])
    await answered(1)
    say({ data: "e", typed: "e" })
    await answered(2)
    assert.deepEqual(sent.map(all => all.map(data => data.length)), [[1], [1, 1], [300_000]])
    await answered(3)
    await answered(4)
    assert.deepEqual([sent[3], heard], [["d", "e"], [[["a"], 1], [["b", "c"], 2], [["x"], 3], [["d", "e"], 4]]])
    // Afterwards the next one goes at once.
    say({ data: "f", typed: "f" })
    assert.deepEqual(sent.at(-1), ["f"])
})
