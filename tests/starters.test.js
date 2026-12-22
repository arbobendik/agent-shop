// Who stands above whom comes out by itself: from who started whom, as long as nothing else was said.
import assert from "node:assert/strict"
import { readFileSync, rmSync } from "node:fs"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, living, put, session } from "./world.js"

// The service's own watching would keep this process alive.
after(() => void setTimeout(process.exit, 500).unref())
put("home/hierarchy.json", "{}")
put("home/settings.json", '{"buttons":true}')
put("home/locks/gate")
for (const number of [1, 2, 3, 4, 5, 6]) session(number, at(`S${number}`))
const { start } = await import("../server/watch.js"), { everything, onChange, sessionOfId } = await import("../server/sessions.js")
const { changeParent } = await import("../server/parents.js"), { readStarters, replaceStarter, starterOf } = await import("../server/starters.js")
const { writeLock } = await import("../server/locks.js"), { wipeList } = await import("../server/wipe-list.js"), { wipe } = await import("../server/wipe.js")
await start()

const until = async (test, ms = 10_000) => {
    for (const end = Date.now() + ms; !await test() && Date.now() < end;) await wait(20)
    assert.ok(await test(), `not within ${ms} ms: ${test}`)
}
const above = number => sessionOfId(ID(number))?.manager ?? null
const saved = () => JSON.parse(readFileSync(at("home/starters.json"), "utf8"))
const end = child => new Promise(resolve => child.once("exit", resolve).kill())
// What the page was told last of each session.
const told = new Map()
onChange(({ type, session }) => type === "session" && told.set(session.id, session))
const live = number => told.get(ID(number))?.pid
// A process on session number, until the page is told of it.
async function begin(number, starter, ready = () => {}) {
    const child = await living(number, at(`S${number}`), starter)
    await ready(child)
    await until(() => live(number) === child.pid)
    return child
}
async function over(number, child) {
    await end(child)
    await until(() => live(number) === null)
}
const chooses = (number, manager) => changeParent(null, { writeHead() {}, end() {} }, [null, ID(number)], { manager })

test("a new session stands below the one that started it, at once and after its end", async () => {
    session(10, at("S10"))
    const first = await begin(10, 1), second = await begin(2, 10)
    assert.deepEqual([above(10), above(2), above(1)], [ID(1), ID(10), null])
    await over(2, second)
    await over(10, first)
    assert.deepEqual([above(10), above(2)], [ID(1), ID(10)])
    assert.deepEqual([saved()[ID(10)], saved()[ID(2)]], [ID(1), ID(10)])
    // As after a restart.
    await readStarters()
    assert.equal(everything().sessions.find(({ id }) => id === ID(2)).manager, ID(10))
})

test("the first starter stays, also when the session wakes its own starter up", async () => {
    const again = await begin(10, 3)
    assert.equal(above(10), ID(1))
    // 1 was never seen running, so nothing is known of it.
    const woken = await begin(1, 10)
    assert.deepEqual([above(1), above(10)], [null, ID(1)])
    await over(1, woken)
    await over(10, again)
})

test("one that he had open himself, and one that the service starts, is below nobody", async () => {
    await over(3, await begin(3, null))
    const woken = await begin(3, 1)
    assert.equal(above(3), null)
    await over(3, woken)
    // The gate writes its lock before the registry has the process.
    const ours = await begin(4, 1, child => writeLock(ID(4), child.pid, "headless"))
    assert.equal(above(4), null)
    await over(4, ours)
    assert.equal(starterOf(ID(4)), null)
})

test("by hand comes before the team file, the team file before the starter, and one that is gone counts for nothing", async () => {
    put("teams/T.txt", `w ${ID(10)}\n`)
    const teams = more => put("home/hierarchy.json", JSON.stringify({ teamsFolder: at("teams"), teams: { "T.txt": ID(5) }, ...more }))
    teams({})
    await until(() => above(10) === ID(5))
    teams({ parents: { [ID(10)]: ID(6) } })
    await until(() => above(10) === ID(6))
    teams({ parents: { [ID(10)]: ID(99) } })
    await until(() => above(10) === ID(5))
    teams({ parents: { [ID(10)]: null } })
    await until(() => above(10) === null)
    teams({ teams: { "T.txt": ID(98) } })
    await until(() => above(10) === ID(1))
})

test("no circles: neither by his choice nor when a starter was put below the one it started", async () => {
    await assert.rejects(chooses(1, ID(2)), { status: 409 })
    put("home/hierarchy.json", JSON.stringify({ parents: { [ID(1)]: ID(2) } }))
    await until(() => above(1) === ID(2))
    assert.deepEqual([above(2), above(10)], [null, null])
    // A new manager for one that has people: they stay below it.
    put("home/hierarchy.json", "{}")
    await until(() => above(10) === ID(1))
    await chooses(10, ID(6))
    await until(() => above(10) === ID(6))
    assert.equal(above(2), ID(10))
})

test("a successor gets the people of the old one; a deleted session leaves no trace, and its people the next starter", async () => {
    put("home/hierarchy.json", "{}")
    await until(() => above(10) === ID(1))
    await replaceStarter(ID(1), ID(6))
    assert.equal(above(10), ID(6))
    // One it started goes on running, and its environment goes on naming it.
    const running = await begin(2, 10), list = await wipeList(ID(10)), agreed = list.delete.map(({ path }) => path)
    assert.ok(agreed.includes(at("home/starters.json")))
    await wipe({ ...list, agreed })
    await until(() => !sessionOfId(ID(10)))
    await over(3, await begin(3, 5))
    assert.ok(!JSON.stringify(saved()).includes(ID(10)))
    assert.equal(above(2), null)
    await over(2, running)
    const next = await begin(2, 6)
    assert.equal(above(2), ID(6))
    await over(2, next)
    // Its file goes without the service: the note stays, but counts for nothing until somebody starts it again.
    rmSync(at(`claude/projects/p/${ID(6)}.jsonl`))
    await until(() => !sessionOfId(ID(6)))
    assert.equal(above(2), null)
    await over(2, await begin(2, 5))
    assert.equal(above(2), ID(5))
})
