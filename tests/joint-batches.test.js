// One click for sessions here and on another machine: this service and one that stands for the agent-shop of a container.
import assert from "node:assert/strict"
import { test } from "node:test"
import { far, here, made, say, session, until } from "./move-world.js"
import { ID, put, putWhole, there } from "./world.js"

async function madeThere(number) {
    put(`w${number}/file`)
    say(number, "first", "far")
    await until(async () => (await session(number))?.machine === "harbour", `session ${number} is seen there`)
}
const ask = (path, body) => here.ask("POST", `/api/batches${path}`, body)
const lists = async (...numbers) => (await ask("/list", { kind: "wipe", ids: numbers.map(ID) })).sessions
const start = all => ask("", { kind: "wipe", sessions: all.map(({ id, digest, sharedAgentFolder }) => ({ id, digest, sharedAgentFolder })) })
const lines = async service => (await service.seen()).batches
const over = async () => {
    await until(async () => (await lines(here))[0]?.isOver, "the line says that it is over")
    return (await lines(here))[0]
}

test("sessions here and there have one list, one click and one line, and closing it closes each part", async () => {
    await made(1)
    for (const number of [2, 3]) await madeThere(number)
    const all = await lists(1, 2, 3)
    assert.deepEqual(all.map(({ id, machine, digest }) => [id, machine, typeof digest]).sort(), [[ID(1), undefined, "string"], [ID(2), "harbour", "string"], [ID(3), "harbour", "string"]])
    assert.ok(all.at(-1).id === ID(1), "those elsewhere come first")
    const { batch } = await start(all)
    const { id, text, members } = await over()
    assert.deepEqual([id, text, members.length, (await lines(here)).length], [batch, "3 deleted.", 3, 1])
    assert.deepEqual([1, 2, 3].map(number => there(`${number > 1 ? "far/" : ""}claude/projects/p/${ID(number)}.jsonl`)), [false, false, false])
    assert.equal((await here.ask("DELETE", `/api/batches/${batch}`)).status, 200)
    await until(async () => !(await lines(here)).length && !(await lines(far)).length, "it is closed on both sides")
})

test("what one machine refuses is said at its sessions, and doesn't keep the others; if all refuse, nothing has begun", async () => {
    await made(4)
    await madeThere(5)
    const [away, own] = await lists(4, 5), { error } = await start([{ ...away, sharedAgentFolder: "x" }])
    assert.match(error, /^harbour: Each session needs the digest/)
    assert.deepEqual(await lines(here), [])
    const { batch } = await start([{ ...away, sharedAgentFolder: "x" }, own])
    assert.match((await over()).text, /^1 deleted, 1 not: w5, because: harbour: Each session needs the digest/)
    await here.ask("DELETE", `/api/batches/${batch}`)
})

test("a part that ends while this service doesn't run is heard of afterwards", async () => {
    await made(6)
    await madeThere(7)
    await start(await lists(6, 7))
    await here.stop()
    await until(async () => (await lines(far))[0]?.isOver, "it is over there")
    await here.start()
    const { text, id } = await over()
    assert.equal(text, "2 deleted.")
    await here.ask("DELETE", `/api/batches/${id}`)
    assert.deepEqual(await lines(here), [])
})

test("when the container is gone, its part has an end, too", async () => {
    await madeThere(8)
    const [list] = await lists(8)
    // Its list has changed, so the deletion asks and stays open.
    const { batch } = await start([{ ...list, digest: "0".repeat(64) }])
    await until(async () => (await lines(here))[0]?.members[0].state === "asks", "it asks")
    putWhole("net", JSON.stringify({ containers: {} }))
    assert.match((await over()).text, /^0 deleted, 1 not: w8, because: Nobody can say what became of it/)
    assert.equal((await here.ask("DELETE", `/api/batches/${batch}`)).status, 200)
})
