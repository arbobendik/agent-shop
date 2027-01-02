// A container that is gone before its session came home, with the stand-ins for the two programs between the machines.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ENVIRONMENT, ID, put, putWhole, session, there } from "./world.js"

const TIMES = { answer: 30_000, between: 15_000, pause: 100, longest: 100, end: 300, gone: 400 }, STAND_IN = name => [process.execPath, join(import.meta.dirname, `${name}.js`)]
put("home/hierarchy.json", "{}")
const { setMachines } = await import("../server/machines.js"), { bringBack, movedAs, setMoved } = await import("../server/moved.js"), { start } = await import("../server/watch.js")
const { applySettings, sessionOfId, transcriptOf } = await import("../server/sessions.js"), { bringItBack, sendOldCopy } = await import("../server/lost.js"), { sourceFor } = await import("../server/move-requests.js"), { jobOf, newJob } = await import("../server/jobs.js")
const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; !await test() && Date.now() < end;) await wait(20)
    assert.ok(await test(), String(test))
}
const file = number => `claude/projects/p/${ID(number)}.jsonl`, aside = number => `home/moved/${ID(number)}.records/p/${ID(number)}.jsonl`, lostOf = number => sessionOfId(ID(number))?.lost ?? null
const list = (...names) => putWhole("net", JSON.stringify({ containers: Object.fromEntries(names.map(name => [name, { port: 1 }])) })), carrying = more => putWhole("carry", JSON.stringify({ here: {}, there: {}, ...more }))
// What a request answers, also one that takes longer.
const ask = (handle, number, body) => new Promise((resolve, reject) => handle(null, { writeHead() {}, end: text => resolve(JSON.parse(text)) }, [null, ID(number)], body).catch(reject)).then(answer => answer, ({ status, message }) => ({ status, error: message }))
// One that has moved into the container `name`.
async function gone(number, name) {
    session(number, at("w"))
    mkdirSync(at(`home/moved/${ID(number)}.records/p`), { recursive: true })
    writeFileSync(at(aside(number)), readFileSync(at(file(number))))
    rmSync(at(file(number)))
    await setMoved(ID(number), "away", { machine: "harbour", container: name, folder: at("w") })
}
for (const [number, name] of [[1, "a1"], [2, "a2"], [3, "a3"]]) await gone(number, name)
list("a1")
carrying({ gone: true })
await start()
const machines = { harbour: { connect: [...STAND_IN("connect"), at("net")], carry: [...STAND_IN("carry"), at("carry")] } }
setMachines(machines, TIMES)
after(() => {
    setMachines({})
    setTimeout(process.exit, 500).unref()
})

test("only one whose container isn't listed for a while stands on the page, read from where it lies aside", async () => {
    await until(() => lostOf(2))
    const { machine, since, canAsk } = lostOf(2)
    assert.deepEqual([machine, typeof since, canAsk, transcriptOf(ID(2)).file, there(file(2)), lostOf(1), sessionOfId(ID(1))], ["harbour", "number", true, at(aside(2)), false, null, null])
    assert.throws(() => sourceFor(ID(2), "harbour"), /was moved to harbour/)
    // One that is listed again after all.
    list("a1", "a3")
    await until(() => sessionOfId(ID(3)) === null)
})

test("it comes back only when the program that carries says that the container is gone, and the machine can be asked", async () => {
    assert.match((await ask(sendOldCopy, 1)).error, /isn't gone/)
    const { at: seen, name, newer } = await ask(sendOldCopy, 2)
    assert.deepEqual([seen, name, newer], [sessionOfId(ID(2)).lastActivity, "w", null])
    for (const [how, reason] of [[{}, /still exists on harbour, although it isn't listed/], [{ silent: "check" }, /Nobody can say whether/]]) {
        carrying(how)
        for (const handle of [sendOldCopy, bringItBack]) assert.match((await ask(handle, 2, { at: seen })).error, reason)
    }
    carrying({ gone: true })
    assert.match((await ask(bringItBack, 2, { at: seen - 1 })).error, /isn't the copy that you have seen/)
    setMachines({ harbour: { ...machines.harbour, connect: [at("nothing")] } }, TIMES)
    await until(() => lostOf(2)?.canAsk === false)
    assert.match((await ask(bringItBack, 2, { at: seen })).error, /can't be reached now/)
    assert.deepEqual([(await movedAs(ID(2))).state, there(file(2))], ["away", false])
    setMachines(machines, TIMES)
    await until(() => lostOf(2)?.canAsk === true)
    assert.deepEqual(await ask(bringItBack, 2, { at: seen }), {})
    await until(() => !lostOf(2))
    assert.deepEqual([await movedAs(ID(2)), there(file(2)), there(aside(2)), transcriptOf(ID(2)).file, existsSync(at(`home/moved/${ID(2)}.records`))], [null, true, false, at(file(2)), false])
})

test("an interruption while it comes back leaves it locked, and he can ask for it again", async () => {
    list("a1")
    await until(() => lostOf(3)?.canAsk)
    const { at: seen } = await ask(sendOldCopy, 3)
    // All of it is in its place already, and only the lock is left.
    await bringBack(ID(3))
    await until(() => transcriptOf(ID(3)).file === at(file(3)))
    assert.deepEqual([(await movedAs(ID(3))).state, lostOf(3).machine], ["away", "harbour"])
    // What a way home that failed left here stays, and he hears of it.
    put(`home/moved/${ID(3)}.left/p/${ID(3)}.jsonl`)
    assert.equal((await ask(sendOldCopy, 3)).newer, at(`home/moved/${ID(3)}.left/p/${ID(3)}.jsonl`))
    assert.deepEqual(await Promise.all([1, 2].map(() => ask(bringItBack, 3, { at: seen }).then(({ error = null }) => error))), [null, "The container of this session isn't gone, or nobody can be sure of it yet. Look again in a minute."])
    await until(() => sessionOfId(ID(3)) && !lostOf(3))
    assert.deepEqual([await movedAs(ID(3)), there(`home/moved/${ID(3)}.left/p/${ID(3)}.jsonl`)], [null, true])
})

test("one that vanishes after the hand-over can go on here, by the question of its move and under the same proof", async () => {
    applySettings({ buttons: true, environment: ENVIRONMENT })
    for (const [number, step] of [[4, "arriving"], [5, "confirming"]]) {
        session(number, at("w"))
        await until(() => sessionOfId(ID(number)))
        await setMoved(ID(number), "leaving", { machine: "harbour", folder: at("w") })
        carrying()
        await newJob("move", { session: ID(number), name: "w", machine: "harbour", to: "harbour", container: `b${number}`, step, handedOver: true, isLocked: true, words: "x", goesOn: false, ended: [], folder: at("w"), lastActivity: sessionOfId(ID(number)).lastActivity })
        assert.match((await ask(sendOldCopy, number)).error, /A move of this session is running/)
        await until(() => jobOf(ID(number)).needs === "again")
        assert.deepEqual([sessionOfId(ID(number)).job.canGoBack, lostOf(number), (await movedAs(ID(number))).container], [true, null, `b${number}`])
        const seen = { at: sessionOfId(ID(number)).lastActivity }
        await until(async () => /still exists/.test((await ask(bringItBack, number, seen)).error))
        assert.equal((await movedAs(ID(number))).state, "leaving")
        carrying({ gone: true })
        assert.deepEqual(await ask(bringItBack, number, seen), {})
        await until(async () => !jobOf(ID(number)) && await movedAs(ID(number)) === null)
        assert.ok(there(file(number)))
    }
})
