// The container of the last session goes with it, with two real services and the stand-ins for the programs between them.
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { after, test } from "node:test"
import { carrying, here, lock, made, move, session, settled, until } from "./move-world.js"
import { at, ID, putWhole } from "./world.js"

const said = [], ending = new AbortController(), drops = () => readFileSync(at("carry.log"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(({ verb }) => verb === "drop").map(({ session, container }) => [session, container])
after(() => ending.abort())
// What the page is told at the end of jobs.
async function listen() {
    const answer = await fetch(`${here.url}/api/events`, { headers: { "x-agent-shop-secret": here.secret }, signal: ending.signal })
    let rest = ""
    for await (const part of answer.body.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + part).split("\n")
        rest = lines.pop()
        said.push(...lines.map(line => JSON.parse(line)).filter(({ job }) => /container/.test(job?.text)).map(({ job }) => job.text))
    }
}
const lists = async (...numbers) => (await here.ask("POST", "/api/batches/list", { kind: "wipe", ids: numbers.map(ID) })).sessions
const there = async number => {
    await made(number)
    await move(number, "harbour")
    await until(async () => (await session(number))?.machine === "harbour" && !await settled(number))
}
const list = number => here.ask("GET", `/api/sessions/${ID(number)}/wipe`), wipe = (number, digest) => here.ask("POST", `/api/sessions/${ID(number)}/wipe`, { digest })

test("a container goes with its last session, when the list has said so and the program that carries agrees", async () => {
    listen().catch(() => {})
    for (const number of [1, 2]) await there(number)
    const [first, second] = [await list(1), await list(2)]
    assert.deepEqual([first.isLast, first.goOn, second.isLast, second.goOn], [undefined, ["w2"], undefined, ["w1"]])
    assert.deepEqual((await lists(1, 2)).map(({ isLast, goOn }) => [isLast, goOn]), [[undefined, []], [true, []]])
    assert.ok((await wipe(1, first.digest)).job)
    await until(() => lock(1) === null)
    // The list that he has seen named another one in there, and not that the container goes.
    const refused = await wipe(2, second.digest)
    assert.deepEqual([refused.status, /isn't what the list said/.test(refused.error), drops()], [409, true, []])
    const { isLast, digest } = await list(2)
    assert.equal(isLast, true)
    assert.ok((await wipe(2, digest)).job)
    await until(() => said.length === 1)
    assert.deepEqual([said, drops(), readFileSync(at("home/left.json"), "utf8"), readFileSync(at("home/drops.json"), "utf8")], [["w2 is deleted, and its container on harbour is gone, too."], [[ID(2), "a1"]], "[]", "[]"])
})

test("it stays with the reason while something is only in there, and a start of the service makes up for what was cut off", async () => {
    await there(3)
    carrying({ fail: "drop" })
    await wipe(3, (await list(3)).digest)
    await until(() => said.length === 2)
    assert.equal(said[1], "w3 is deleted, but not its container on harbour: The drop went wrong.")
    assert.deepEqual(JSON.parse(readFileSync(at("home/left.json"), "utf8")).map(({ sent }) => sent), [ID(3)])
    carrying()
    await here.stop()
    putWhole("home/drops.json", "{broken")
    await here.start()
    await here.stop()
    putWhole("home/drops.json", JSON.stringify([{ click: 1, kind: "wipe", session: ID(3), name: "w3", folder: at("w3"), machine: "harbour", container: "a1" }]))
    await here.start()
    await until(() => readFileSync(at("home/left.json"), "utf8") === "[]")
    assert.ok(existsSync(at("w3/file")) && drops().length === 3)
})
