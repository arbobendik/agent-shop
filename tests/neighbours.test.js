import assert from "node:assert/strict"
import { chmodSync, mkdirSync, rmSync, symlinkSync } from "node:fs"
import { test } from "node:test"
import { at, ID, living, put, session } from "./world.js"

const { neighbours } = await import("../server/neighbours.js")
const { setHierarchy } = await import("../server/sessions.js")
const teams = (unread = []) => setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread })
const look = name => neighbours(ID(1), at(name), null)
// The next test finds it in the folder until it is gone.
const end = process => new Promise(resolve => process.once("exit", resolve).kill())
teams()

test("nobody else, and an ended session that only passed through", async () => {
    session(1, at("A"))
    put("A/.agent/x")
    session(2, at("B"))
    assert.deepEqual(await look("A"), { reason: null, isLater: false, before: [], ended: [] })
    session(3, at("B"), at("A"), at("B"))
    assert.deepEqual((await look("A")).ended.map(({ id }) => id), [ID(3)])
})

test("a running session that was started elsewhere works here now", async () => {
    session(4, at("B"))
    const process = await living(4, at("A"))
    assert.match((await look("A")).reason, /live-4 is running/)
    await end(process)
})

test("a running session reaches the .agent through a link", async () => {
    mkdirSync(at("E"))
    symlinkSync(at("A/.agent"), at("E/.agent"))
    session(5, at("E"))
    const process = await living(5, at("E"))
    assert.match((await look("A")).reason, /live-5 is running/)
    await end(process)
})

test("a process of Claude Code that isn't in the registry yet", async () => {
    const process = await living(null, at("A"))
    assert.match((await look("A")).reason, new RegExp(`process ${process.pid} is running`))
    await end(process)
})

test("what can't be read counts as in need of the folder", async () => {
    const file = `claude/projects/p/${ID(6)}.jsonl`
    put(file)
    chmodSync(at(file), 0)
    assert.match((await look("A")).reason, /isn't certain: .*EACCES/)
    rmSync(at(file))
    teams(["team.txt"])
    assert.match((await look("A")).reason, /isn't certain: The team list team.txt/)
    teams()
    const process = await living(7, at("B"))
    put(`claude/sessions/${process.pid}.json`, '{"pid":')
    assert.match((await look("A")).reason, /isn't certain: The registry entry of process/)
    await end(process)
})
