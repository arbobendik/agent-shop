// The X at a session whose container is gone: what lies here of it goes, but only when that is proved once more.
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ENVIRONMENT, ID, put, putWhole, root, session, there } from "./world.js"

const TIMES = { answer: 30_000, between: 15_000, pause: 100, longest: 100, end: 300, gone: 400 }, STAND_IN = name => [process.execPath, join(import.meta.dirname, `${name}.js`)]
put("home/hierarchy.json", "{}")
const { setMachines } = await import("../server/machines.js"), { movedAs, setMoved } = await import("../server/moved.js"), { start } = await import("../server/watch.js")
const { sessionOfId } = await import("../server/sessions.js"), { bringItBack } = await import("../server/lost.js"), { lastJobOf } = await import("../server/jobs.js"), { wipeList } = await import("../server/wipe-list.js"), { startWipe, wipe } = await import("../server/wipe.js")
const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; !await test() && Date.now() < end;) await wait(20)
    assert.ok(await test(), String(test))
}
const moved = (number, kind = "") => `home/moved/${ID(number)}${kind}`, carrying = more => putWhole("carry", JSON.stringify({ here: {}, there: {}, ...more }))
const ask = (handle, number, body) => new Promise((resolve, reject) => handle(null, { writeHead() {}, end: text => resolve(JSON.parse(text)) }, [null, ID(number)], body).catch(reject)).then(answer => answer, ({ message }) => ({ error: message }))
// One that has left for the container `name`, with everything that can lie here of it.
async function gone(number, name, folder = `W${number}`) {
    session(number, at(folder))
    const file = `claude/projects/p/${ID(number)}.jsonl`, text = readFileSync(at(file))
    rmSync(at(file))
    mkdirSync(at(`${moved(number, ".records")}/p/${ID(number)}/subagents`), { recursive: true })
    writeFileSync(at(`${moved(number, ".records")}/p/${ID(number)}.jsonl`), text)
    for (const path of [`${folder}/.agent/file`, `${moved(number, ".left")}/p/${ID(number)}.jsonl`, `claude/file-history/${ID(number)}/x`, `tmp/p/${ID(number)}/x`]) put(path)
    put(moved(number, ".own"), "{}")
    await setMoved(ID(number), "away", { machine: "harbour", container: name, folder: at(folder) })
}
const line = number => `${JSON.stringify({ display: "x".repeat(80), pastedContents: {}, timestamp: 1, project: "/w", sessionId: ID(number) })}\n`
put("claude/history.jsonl", [1, 2, 9].map(line).join(""))
for (const [number, folder] of [[1, "W1"], [2, "W2"], [3, "W2"], [4, "W4"]]) await gone(number, number === 3 ? "a1" : "b1", folder)
putWhole("net", JSON.stringify({ containers: { a1: { port: 1 } } }))
carrying({ gone: true })
put("home/settings.json", JSON.stringify({ buttons: true, environment: ENVIRONMENT }))
await start()
setMachines({ harbour: { connect: [...STAND_IN("connect"), at("net")], carry: [...STAND_IN("carry"), at("carry")] } }, TIMES)
after(() => {
    setMachines({})
    setTimeout(process.exit, 500).unref()
})
await until(() => [1, 2, 4].every(number => sessionOfId(ID(number))?.lost))
const pathsOf = number => [".left", ".own", ".records", ""].map(kind => at(moved(number, kind)))

test("the list names all that lies here of it, and there is none without the proof", async () => {
    const { delete: found, process } = await wipeList(ID(1)), paths = found.map(({ path }) => path)
    assert.ok(paths.every(path => path.startsWith(root)))
    assert.equal(process, null)
    assert.deepEqual(paths.slice(-4), pathsOf(1))
    for (const path of ["W1/.agent", `claude/file-history/${ID(1)}`, `tmp/p/${ID(1)}`, "claude/history.jsonl"]) assert.ok(paths.includes(at(path)), path)
    for (const [how, reason] of [[{}, /still exists on harbour/], [{ silent: "check" }, /Nobody can say whether/]]) {
        carrying(how)
        await assert.rejects(wipeList(ID(1)), reason)
    }
    carrying({ gone: true })
})

test("without the proof nothing goes, with it all of it, and the lock last", async () => {
    const { digest } = await wipeList(ID(1)), list = await wipeList(ID(1))
    carrying()
    assert.match((await ask(startWipe, 1, { digest })).error, /still exists/)
    const what = { ...list, agreed: list.delete.map(({ path }) => path) }
    await assert.rejects(wipe(what), /still exists/)
    assert.ok([...pathsOf(1), at("W1/.agent/file"), at(`claude/file-history/${ID(1)}/x`)].every(path => there(path.slice(root.length + 1))))
    carrying({ gone: true })
    const before = readFileSync(at("claude/history.jsonl"), "utf8")
    assert.ok((await ask(startWipe, 1, { digest })).job)
    // While it goes on nobody can have it back.
    assert.match((await ask(bringItBack, 1, { at: 0 })).error, /A wipe of this session is running/)
    await until(() => !lastJobOf(ID(1)) && !sessionOfId(ID(1)))
    assert.deepEqual([...pathsOf(1).map(path => there(path.slice(root.length + 1))), there("W1/.agent"), there("W1"), there(`claude/file-history/${ID(1)}`)], [false, false, false, false, false, true, false])
    const now = readFileSync(at("claude/history.jsonl"), "utf8")
    assert.deepEqual([now.length, now.includes(ID(1)), now.includes(line(2)), now.includes(line(9))], [before.length, false, true, true])
})

test("an .agent that one on another machine needs when it comes home stays", async () => {
    const { keep, delete: found } = await wipeList(ID(2))
    assert.match(keep.find(({ path }) => path === at("W2/.agent")).reason, new RegExp(`^${ID(3)} was moved to harbour and needs it when it comes home`))
    assert.ok(!found.some(({ path }) => path === at("W2/.agent") || path.includes(ID(3))))
    // That one's container goes, too: now it is his choice, as with an ended one.
    putWhole("net", JSON.stringify({ containers: {} }))
    await until(() => sessionOfId(ID(3))?.lost)
    assert.deepEqual((await wipeList(ID(2))).formerSessions.map(({ id }) => id), [ID(3)])
})

test("one that isn't locked any more when its deletion begins, or in the middle of it, keeps the rest", async () => {
    const list = await wipeList(ID(4)), what = { ...list, agreed: list.delete.map(({ path }) => path) }, lock = at(moved(4)), text = readFileSync(lock, "utf8")
    rmSync(lock)
    await assert.rejects(wipe(what), /isn't on another machine any more/)
    assert.ok(there("W4/.agent/file") && there(`claude/file-history/${ID(4)}/x`))
    writeFileSync(lock, text)
    let asked = 0
    // The proof is asked for before each path. After the second time the session comes back.
    await assert.rejects(wipe({ ...what, proof: async () => void (++asked === 2 && setImmediate(() => rmSync(lock))) }), /isn't on another machine any more/)
    writeFileSync(lock, text)
    assert.ok(asked < 6 && there(`${moved(4, ".records")}/p/${ID(4)}.jsonl`))
})

test("the lock stays as long as the conversation does, and cut off between the two the next try takes it", async () => {
    const list = await wipeList(ID(4)), what = { ...list, agreed: list.delete.map(({ path }) => path) }, folder = at(`${moved(4, ".records")}/p`)
    chmodSync(folder, 0o555)
    const failure = await wipe(what).then(() => null, ({ message }) => message)
    chmodSync(folder, 0o755)
    assert.match(failure, /Not finished.*The rights to it are missing/)
    assert.deepEqual([(await movedAs(ID(4))).state, there(`${moved(4, ".records")}/p/${ID(4)}.jsonl`), there("W4/.agent")], ["away", true, false])
    rmSync(at(`${moved(4, ".records")}/p/${ID(4)}.jsonl`))
    assert.ok((await wipe(what)).every(({ path }) => !path.startsWith(at("home/moved"))))
    assert.deepEqual([await movedAs(ID(4)), there(moved(4, ".records")), there(moved(4, ".left"))], [null, false, false])
})
