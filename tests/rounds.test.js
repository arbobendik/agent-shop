import assert from "node:assert/strict"
import { test } from "node:test"
import { createRounds, isOver, standing } from "../page/rounds.js"

const settled = () => new Promise(resolve => setImmediate(resolve))
const people = (...ids) => ids.map(id => ({ id, name: `name of ${id}` }))
const READ = { at: 1 }

// A service that answers when the test says so, and what the page then shows.
function world(stored) {
    const sent = [], asked = [], seen = { rounds: [] }
    const waiting = list => (id, kind, key) => new Promise(resolve => list.push({ id, kind, key, answer: async answer => (resolve(answer), settled()) }))
    const rounds = createRounds({ tell: waiting(sent), ask: waiting(asked), changed: all => (seen.rounds = all) }, stored)
    return { rounds, sent, asked, states: () => seen.rounds.flatMap(({ rows }) => rows.map(({ state }) => state)), first: () => seen.rounds[0], seen }
}
const to = list => list.map(({ id, kind }) => `${id} ${kind}`)

test("at most three messages are on their way, also with a second round, and two to one session go one after the other", async () => {
    const { rounds, sent } = world()
    rounds.start("warning", people("a", "b"))
    rounds.start("praise", people("a", "c", "d"))
    assert.deepEqual(to(sent), ["a warning", "b warning", "c praise"])
    await sent[1].answer(READ)
    assert.deepEqual(to(sent.slice(3)), ["d praise"], "a still has its warning on the way")
    await sent[0].answer(READ)
    assert.deepEqual(to(sent.slice(4)), ["a praise"])
})

test("the same words go once to each, however often they are asked for meanwhile", async () => {
    const { rounds, sent, seen, first } = world()
    rounds.start("warning", people("a", "b", "c", "d"))
    rounds.start("warning", people("a", "b", "c", "d"))
    assert.equal(seen.rounds.length, 1)
    for (let index = 0; index < 4; index++) await sent[index].answer(READ)
    assert.deepEqual(sent.map(({ id }) => id), ["a", "b", "c", "d"])
    assert.equal(standing(first()), "4 of 4 delivered")
})

test("a failure stops nobody else, has its reason, and only it is tried again", async () => {
    const { rounds, sent, seen, first, states } = world()
    rounds.start("praise", people("a", "b", "c", "d"))
    await sent[0].answer({ error: "It asks first." })
    await sent[1].answer({ waiting: "Waits" })
    await sent[2].answer(READ)
    await sent[3].answer({ error: "Perhaps it still arrives.", maybe: true })
    assert.equal(standing(first()), "1 of 4 delivered, 1 waiting to be read, 1 not delivered, 1 uncertain")
    assert.equal(first().rows[0].text, "It asks first.")
    rounds.again(first().id)
    assert.deepEqual(sent.map(({ id }) => id), ["a", "b", "c", "d", "a"])
    assert.notEqual(sent[4].key, sent[0].key)
    await sent[4].answer(READ)
    rounds.settled({ type: "delivered", id: "b" })
    assert.deepEqual(states(), ["done", "done", "done", "unsure"])
    rounds.close(first().id)
    assert.deepEqual(seen.rounds, [])
})

test("after a reload the service says what became of each, nothing is sent by itself, and only what never went is tried again", async () => {
    const states = ["waits", "goes", "goes", "goes", "goes", "later", "done"]
    const rows = states.map((state, index) => ({ id: `s${index}`, name: "n", key: `k${index}`, since: 5, state, text: "" }))
    const { rounds, sent, asked, first, states: now } = world([{ id: "r", kind: "warning", rows }])
    rounds.resume()
    assert.deepEqual(asked.map(({ key }) => key), ["k1", "k2", "k3", "k4", "k5"])
    assert.ok(!isOver(first()))
    await asked[0].answer(READ)
    await asked[1].answer({ never: true })
    await asked[2].answer({ error: "Nobody knows whether this arrived.", maybe: true })
    await asked[3].answer({ error: "It asks first." })
    await asked[4].answer(READ)
    assert.deepEqual(now(), ["failed", "done", "failed", "unsure", "failed", "done", "done"])
    assert.equal(sent.length, 0)
    assert.ok(isOver(first()))
    rounds.again("r")
    for (const { answer } of sent) await answer(READ)
    assert.deepEqual(sent.map(({ id }) => id), ["s0", "s2", "s4"])
})

test("a connection that breaks leaves its message uncertain, and those behind it unsent", async () => {
    const { rounds, sent, states } = world()
    rounds.start("warning", people("a", "b", "c", "d", "e"))
    await sent[0].answer({ error: "The service doesn't answer.", isAway: true })
    assert.equal(sent.length, 3)
    assert.deepEqual(states(), ["unsure", "goes", "goes", "failed", "failed"])
})

test("while the page is left nothing more is sent", async () => {
    const { rounds, sent, states } = world()
    rounds.start("warning", people("a", "b", "c", "d"))
    rounds.hold(true)
    await sent[0].answer(READ)
    assert.deepEqual(states(), ["done", "goes", "goes", "waits"])
    rounds.hold(false)
    assert.equal(sent.length, 4)
})

test("every round comes to an end, also when an answer never comes, and a late one still counts", async context => {
    context.mock.timers.enable({ apis: ["setTimeout"] })
    const { rounds, sent, first, states } = world()
    rounds.start("praise", people("a", "b"))
    await sent[0].answer({ waiting: "Waits" })
    assert.ok(!isOver(first()))
    context.mock.timers.tick(3 * 60_000)
    assert.deepEqual(states(), ["later", "unsure"])
    assert.ok(isOver(first()), "it can be closed")
    context.mock.timers.tick(7 * 60_000)
    assert.match(first().rows[0].text, /No answer from it/)
    rounds.settled({ type: "delivered", id: "a" })
    assert.deepEqual(states(), ["done", "unsure"])
    await sent[1].answer(READ)
    assert.deepEqual(states(), ["done", "done"])
})
