import assert from "node:assert/strict"
import { test } from "node:test"
import { createRounds, isOver, standing } from "../page/rounds.js"

const settled = () => new Promise(resolve => setImmediate(resolve))
const people = (...ids) => ids.map(id => ({ id, name: `name of ${id}` }))
// A service that answers when the test says so.
function service() {
    const open = []
    return { open, tell: (id, kind) => new Promise(resolve => open.push({ id, kind, answer: resolve })) }
}

test("at most three messages are on their way, also with a second round, and two to one session go one after the other", async () => {
    const { open, tell } = service()
    const rounds = createRounds(tell, () => {})
    rounds.start("warning", people("a", "b"))
    rounds.start("praise", people("a", "c", "d"))
    assert.deepEqual(open.map(({ id, kind }) => id + kind), ["awarning", "bwarning", "cpraise"])
    open[1].answer({})
    await settled()
    assert.deepEqual(open.slice(3).map(({ id }) => id), ["d"], "a still has its warning on the way")
    open[0].answer({})
    await settled()
    assert.deepEqual(open.slice(4).map(({ id, kind }) => id + kind), ["apraise"])
})

test("the same words go once to each, however often they are asked for meanwhile", async () => {
    const { open, tell } = service()
    let last = []
    const rounds = createRounds(tell, all => (last = all))
    rounds.start("warning", people("a", "b", "c", "d"))
    rounds.start("warning", people("a", "b", "c", "d"))
    assert.equal(last.length, 1)
    for (let index = 0; index < 4; index++) {
        open[index].answer({})
        await settled()
    }
    assert.deepEqual(open.map(({ id }) => id), ["a", "b", "c", "d"])
    assert.equal(standing(last[0]), "4 of 4 delivered")
})

test("a failure stops nobody else, has its reason, and only it is tried again", async () => {
    const { open, tell } = service()
    let last = []
    const rounds = createRounds(tell, all => (last = all))
    rounds.start("praise", people("a", "b", "c"))
    open[0].answer({ error: "It asks first." })
    open[1].answer({ waiting: "Waits" })
    open[2].answer({})
    await settled()
    assert.equal(standing(last[0]), "1 of 3 delivered, 1 waiting to be read, 1 not delivered")
    assert.equal(last[0].rows[0].text, "It asks first.")
    rounds.settled({ type: "delivered", id: "b" })
    assert.ok(isOver(last[0]))
    rounds.again(last[0])
    assert.deepEqual(open.map(({ id }) => id), ["a", "b", "c", "a"])
    open[3].answer({})
    await settled()
    assert.equal(standing(last[0]), "3 of 3 delivered")
    rounds.close(last[0])
    assert.deepEqual(last, [])
})

test("after a reload nothing is sent by itself, and what wasn't sent is said", () => {
    const { open, tell } = service()
    let last = []
    const rows = ["waits", "goes", "later", "done"].map(state => ({ id: state, name: state, state, text: "" }))
    createRounds(tell, all => (last = all), [{ kind: "warning", rows }]).show()
    assert.equal(open.length, 0)
    assert.deepEqual(last[0].rows.map(({ state }) => state), ["failed", "failed", "later", "done"])
    assert.match(last[0].rows[1].text, /Look into its chat/)
})
