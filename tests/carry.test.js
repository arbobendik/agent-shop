import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, there } from "./world.js"

const { carry, endCarry } = await import("../server/carry.js"), { setMachines } = await import("../server/machines.js")
const program = [process.execPath, join(import.meta.dirname, "carry.js"), at("carry")], use = more => put("carry", JSON.stringify({ here: { claude: at("claude"), shop: at("home") }, there: { claude: at("far/claude"), shop: at("far/home") }, ...more }))
const what = number => ({ session: ID(number), to: "there", container: null, folder: at("w"), paths: [{ path: at(`claude/projects/p/${ID(number)}.jsonl`), kind: "own" }] }), log = () => readFileSync(at("carry.log"), "utf8").trim().split("\n").map(line => JSON.parse(line))
setMachines({ harbour: { connect: ["sleep", "9"], carry: program }, lake: { connect: ["sleep", "9"], carry: "x" }, bay: { connect: ["sleep", "9"], carry: [at("missing")] } })
after(() => setMachines({}))
for (const number of [1, 2]) {
    put(`claude/projects/p/${ID(number)}.jsonl`, "words")
    put(`home/moved/${ID(number)}`, "{}")
}

test("it gets one object, tells how far it is, and its last line is the answer", async () => {
    use()
    const lines = []
    assert.equal((await carry("harbour", "check", what(1))).bytes, 2000)
    assert.deepEqual(await carry("harbour", "send", what(1), { onLine: line => lines.push([line.text, line.bytes, line.of]) }), { done: true, container: "a1" })
    assert.deepEqual([lines, log()[1].v, there(`far/claude/projects/p/${ID(1)}.jsonl`)], [[["Copying", 1000, 2000]], 1, true])
})

test("whatever isn't a whole success is a failure with a sentence", async () => {
    for (const [settings, verb, machine, reason] of [[{ fail: "send" }, "send", "harbour", /^The send went wrong\.$/], [{ silent: "send" }, "send", "harbour", /ended before it was through \(1\)/],
        [{}, "send", "lake", /settings\.json names no program/], [{}, "send", "nowhere", /settings\.json names no program/], [{}, "send", "bay", /missing can't be started: .*ENOENT/]]) {
        use(settings)
        await assert.rejects(carry(machine, verb, what(1)), { message: reason })
    }
})

test("two never carry at the same time; one is ended by a stop, and one of an earlier service before the next begins", async () => {
    use({ slow: 300 })
    let running = 0, most = 0
    await Promise.all([1, 2].map(number => carry("harbour", "send", what(number), { onStart: () => { most = Math.max(most, ++running) } }).then(() => running--)))
    assert.equal(most, 1)
    use({ slow: 9000 })
    let handle
    const stopped = carry("harbour", "send", what(1), { onStart: given => { handle = given }, onLine: () => handle.stop() })
    await assert.rejects(stopped, /ended before it was through/)
    const other = carry("harbour", "send", what(1), { onStart: given => { handle = given } }).then(() => null, error => error)
    while (!handle.pid || !existsSync(`/proc/${handle.pid}`)) await wait(5)
    await endCarry({ pid: handle.pid, start: "1" })
    assert.ok(existsSync(`/proc/${handle.pid}`), "another process with this number is left alone")
    await endCarry(handle)
    assert.match((await other).message, /ended before it was through/)
})
