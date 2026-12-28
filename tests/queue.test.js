import assert from "node:assert/strict"
import { test } from "node:test"
import { atMost } from "../server/queue.js"

test("so many run at once, the others follow in their order, also after one that fails", async () => {
    const fewAtOnce = atMost(3), running = new Set(), begun = [], ends = []
    let most = 0
    const all = [0, 1, 2, 3, 4, 5, 6].map(number => fewAtOnce(async () => {
        begun.push(number)
        most = Math.max(most, running.add(number).size)
        await new Promise(resolve => ends.push(resolve))
        running.delete(number)
        if (number === 1) throw new Error("no")
        return number
    }))
    const results = Promise.allSettled(all)
    while (begun.length < 7) {
        await new Promise(setImmediate)
        ends.shift()?.()
    }
    ends.forEach(end => end())
    assert.deepEqual((await results).map(({ value, reason }) => value ?? reason.message), [0, "no", 2, 3, 4, 5, 6])
    assert.deepEqual([begun, most], [[0, 1, 2, 3, 4, 5, 6], 3])
})
