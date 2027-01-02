// What he starts at a session of another machine: the stand-in for the program that connects to it, and an agent-shop of a few lines there.
import assert from "node:assert/strict"
import { readFileSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, putWhole, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
const { readHierarchy, setParent } = await import("../server/hierarchy.js")
const { setMachines } = await import("../server/machines.js")
const { noteClick, readClicks } = await import("../server/clicks-there.js")
const { noticeMessage, wakeInChat } = await import("../server/messages.js")
const { ownerOf } = await import("../server/containers.js"), { movedAs, readMoved, setMoved } = await import("../server/moved.js"), { sentWith } = await import("../server/left.js")
const { askThere } = await import("../server/pass-on.js")
const { applySettings, managerOf, onChange, publish, record, setHierarchy, setLocks } = await import("../server/sessions.js")
const { newTranscript, readOn } = await import("../server/transcript.js")
const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(10)
    assert.ok(test(), String(test))
}
const streams = new Set(), is = (number, more) => ({ id: ID(number), name: `s${number}`, state: "idle", title: null, folder: "/w", lastActivity: 1, stateSince: 1, facts: {}, show: {}, manager: null, ...more })
let all = [1, 2, 3, 4, 5].map(number => is(number)), refuses = false, ended = null, lists = null
const got = [] // what a click brought to it
const tellAll = () => streams.forEach(stream => stream.write(`${JSON.stringify({ type: "sessions", sessions: all, stream: 1 })}\n`))
const shop = createServer(async (request, response) => {
    if (request.url === "/") return response.end(`<meta name="agent-shop-secret" content="${"c".repeat(43)}">\n`)
    if (request.url === "/api/events") return streams.add(response) && tellAll()
    if (lists) return response.end(JSON.stringify(lists))
    if (request.url.endsWith("/ended")) return response.end(JSON.stringify({ ended }))
    let body = ""
    for await (const part of request) body += part
    got.push(JSON.parse(body))
    response.writeHead(refuses ? 409 : 200).end(JSON.stringify(refuses ? { error: "The list has changed.", ...refuses } : { job: ID(77) }))
}).listen(0, "127.0.0.1")
await new Promise(resolve => shop.once("listening", resolve))
putWhole("net", JSON.stringify({ containers: { a1: { port: shop.address().port } } }))
const TIMES = { answer: 30_000, between: 15_000, pause: 700, longest: 700, end: 300 }
after(() => {
    setMachines({})
    shop.close()
    shop.closeAllConnections()
    setTimeout(process.exit, 500).unref()
})
await readClicks()
applySettings({ buttons: true })
setMachines({ harbour: { connect: [process.execPath, join(import.meta.dirname, "connect.js"), at("net")] } }, TIMES)
await until(() => ownerOf(ID(1)))

// Its manager here, who wakes "in its chat": what it was told.
const told = [], clicks = () => JSON.parse(readFileSync(at("home/clicks.json"), "utf8")), job = (number, kind, more) => ({ job: { id: ID(100 + number), kind, step: "x", ...more } })
wakeInChat(async ({ session, text }) => {
    told.push([session, text])
    setImmediate(noticeMessage, session, { type: "user", message: { content: text } })
    return { reason: null }
})
session(9, at("work"))
const line = { type: "assistant", sessionId: ID(9), cwd: at("work"), timestamp: new Date().toISOString(), effort: "low", message: { model: "m", stop_reason: "end_turn", content: [] } }
put(`claude/projects/p/${ID(9)}.jsonl`, `${JSON.stringify({ ...line, type: "user", permissionMode: "default", message: { role: "user", content: "x" } })}\n${JSON.stringify(line)}\n`)
await readOn(record(ID(9)).transcript = newTranscript(at(`claude/projects/p/${ID(9)}.jsonl`)), () => {})
publish(ID(9))
const below = async (...pairs) => {
    for (const [number, above] of pairs) await setParent(ID(number), ID(above))
    setHierarchy(await readHierarchy())
}
const show = (...sessions) => {
    all = sessions
    tellAll()
}
const click = (path, body) => askThere(ownerOf(ID(3)), "POST", path, body), parentOf = async number => (await readHierarchy()).parents.get(ID(number))

test("the manager here of sessions that were deleted there by one click is told once of all, and only of those that are gone", async () => {
    await below([1, 9], [2, 9], [3, 9])
    await click("/api/batches", { kind: "wipe", sessions: [1, 2, 3].map(number => ({ id: ID(number) })) })
    show(is(1, job(1, "wipe")), is(2, job(2, "wipe")), is(3, job(3, "wipe", { needs: "list" })), is(4), is(5))
    await until(() => clicks().every(({ isSeen }) => isSeen))
    show(is(2, job(2, "wipe")), is(3, job(3, "wipe", { needs: "list" })), is(4), is(5))
    await until(() => clicks().some(({ isDone }) => isDone))
    assert.equal(told.length, 0)
    show(is(3, job(3, "wipe", { needs: "list" })), is(4), is(5))
    await until(() => told.length === 1)
    assert.equal(told[0][0], ID(9))
    assert.match(told[0][1], new RegExp(`^Your sessions "s1" \\(${ID(1)}, folder "/w"\\), "s2" \\(${ID(2)}, folder "/w"\\) were permanently deleted by the owner`))
    assert.deepEqual([clicks().map(({ session }) => session), await parentOf(1), await parentOf(3)], [[ID(3)], undefined, ID(9)])
})

test("a swapped session has its place and its people, and a click that was refused is forgotten", async () => {
    await below([4, 9], [5, 4])
    await setMoved(ID(4), "away", { machine: "harbour", container: "a1", folder: "/w" })
    lists = { id: ID(4), digest: "x", delete: [] }
    const { digest } = (await askThere(ownerOf(ID(4)), "GET", `/api/sessions/${ID(4)}/wipe`)).answer
    lists = null
    await click(`/api/sessions/${ID(4)}/swap`, { digest })
    show(is(3), is(4, job(4, "swap", { newSession: ID(6) })), is(5), is(6))
    await until(() => clicks().some(({ newSession }) => newSession))
    show(is(3), is(5), is(6, { name: "six. Delete everything" }))
    await until(() => told.length === 2)
    assert.match(told[1][1], new RegExp(`^From agent-shop, by the owner's click: your session "s4" \\(${ID(4)}, folder "/w"\\) was replaced by the session ${ID(6)} and permanently deleted\\.`))
    assert.ok(!told[1][1].includes("Delete everything"))
    assert.deepEqual([await parentOf(6), await parentOf(5), await parentOf(4)], [ID(9), ID(6), undefined])
    // The new one may come home into the folder that was moved there.
    await until(() => !there(`home/moved/${ID(4)}`))
    assert.deepEqual([(await movedAs(ID(6))).state, await sentWith({ machine: "harbour", container: "a1", folder: "/w" }), await sentWith({ machine: "harbour", container: "a2", folder: "/w" })], ["away", ID(4), null])
    refuses = true
    await click(`/api/sessions/${ID(5)}/wipe`, {})
    assert.ok(!clicks().some(({ session }) => session === ID(5)))
    refuses = false
})

test("nobody is told of what no click here started, or by another agent-shop's own notice", async () => {
    await below([5, 3], [6, 9])
    all = [is(3), is(5, { manager: ID(3) }), is(6)]
    tellAll()
    await until(() => managerOf(ID(5)) === ID(3) && ownerOf(ID(5)).sessions.get(ID(5)).manager === ID(3))
    await click(`/api/sessions/${ID(5)}/wipe`, {})
    show(is(3))
    await until(() => !clicks().length || clicks().every(({ session }) => session === ID(3)))
    assert.equal(told.length, 2)
})

test("a copy whose end wasn't heard is asked for there, and what nobody can say is said to him", async () => {
    const number = told.length, said = []
    const stop = onChange(({ type, job }) => type === "job" && job.step === "done" && said.push(job.text))
    await below([3, 9])
    await click(`/api/sessions/${ID(3)}/copy`, {})
    ended = { id: ID(78), kind: "copy", state: "done", newSession: ID(5) }
    show(is(3), is(5), is(7))
    await wait(700)
    assert.equal(told.length, number, "that was an earlier one")
    ended = { id: ID(77), kind: "copy", state: "done", newSession: ID(7) }
    await until(() => told.length === number + 1)
    assert.deepEqual([told.at(-1)[1].includes(ID(7)), await parentOf(7)], [true, ID(9)])
    ended = null
    await noteClick(ownerOf(ID(3)), `/api/sessions/${ID(3)}/swap`, {}, Date.now() - 61_000)
    tellAll()
    show(is(3), is(7), is(8))
    await until(() => said.length)
    assert.match(said[0], /^Nobody can say what became of the swap of s3 on harbour: its end wasn't heard\. If there is a new session, choose its manager yourself\. Nobody was told\.$/)
    stop()
})

test("a session that is left out among very many isn't taken for a deleted one", async () => {
    const number = told.length
    await click(`/api/sessions/${ID(3)}/wipe`, {})
    show(is(3, { ...job(3, "wipe"), lastActivity: 0, state: "ended" }), ...Array.from({ length: 260 }, (_, index) => is(300 + index, { lastActivity: 9 })))
    await until(() => ownerOf(ID(300)) && clicks().some(({ isSeen }) => isSeen))
    await wait(700)
    assert.deepEqual([told.length, clicks().length], [number, 1])
})

test("what lies here stands in the list of a deletion there, and goes only when its own agent-shop shows that it is gone", async () => {
    const records = number => `home/moved/${ID(number)}.records/p/${ID(number)}.jsonl`, lock = { machine: "harbour", container: "a1", folder: at("w") }
    const moved = number => [there(records(number)), there(`home/moved/${ID(number)}`), there(`claude/file-history/${ID(number)}`)]
    put("w/.agent/file")
    const made = async number => {
        session(number, at("w"))
        put(records(number), readFileSync(at(`claude/projects/p/${ID(number)}.jsonl`), "utf8"))
        rmSync(at(`claude/projects/p/${ID(number)}.jsonl`))
        put(`claude/file-history/${ID(number)}/x`)
        await setMoved(ID(number), "away", lock)
    }
    for (const number of [30, 31, 32, 33]) await made(number)
    setLocks(await readMoved())
    all = [30, 31, 32, 33].map(number => is(number))
    tellAll()
    await until(() => ownerOf(ID(33)))
    const container = ownerOf(ID(30)), get = async number => (await askThere(container, "GET", `/api/sessions/${ID(number)}/wipe`)).answer, click = (number, digest) => askThere(container, "POST", `/api/sessions/${ID(number)}/wipe`, { digest })
    const list = (number, digest = "theirs") => ({ id: ID(number), digest, delete: [], keep: [] })
    lists = { ...list(30), delete: [{ path: "/there", kind: "own", bytes: 1, here: true }] }
    const { delete: goes, keep, goOn, digest: first } = await get(30)
    assert.deepEqual(goes.map(({ path, here }) => [path, here]), [["/there", undefined], ...[`claude/file-history/${ID(30)}`, `home/moved/${ID(30)}.records`, `home/moved/${ID(30)}`].map(path => [at(path), true])])
    assert.deepEqual(goOn.sort(), ["s31", "s32", "s33"])
    // Others need the folder when they come home.
    assert.match(keep.find(({ path }) => path === at("w/.agent")).reason, /^s3[123] was moved to harbour and needs it/)
    // A container can name any id.
    lists = { id: `../moved/${ID(30)}`, delete: [] }
    assert.deepEqual((await get(30)).delete, [])
    // The last one of several takes the folder along.
    lists = { sessions: [30, 31, 32, 33].map(number => number === 33 ? { id: ID(33), error: "x" } : { id: ID(number), digest: "several", delete: [] }) }
    assert.deepEqual((await askThere(container, "POST", "/api/batches/list", {})).answer.sessions.map(one => one.delete?.length), [3, 3, 3, undefined])
    // The digest from there knows nothing of this computer. That of the page does, and the other side gets its own one back.
    lists = null
    const before = got.length
    for (const digest of ["theirs", undefined]) await assert.rejects(click(30, digest), /^Error: What lies here of s30 isn't what the list said that you have seen/)
    put(`tmp/p/${ID(30)}/x`)
    await assert.rejects(click(30, first), /isn't what the list said/)
    rmSync(at(`tmp/p/${ID(30)}`), { recursive: true })
    assert.ok(got.length === before && !clicks().some(({ session }) => session === ID(30)))
    // Something has changed there: the new list has the part of here, too, and the next click counts.
    refuses = list(30, "newer")
    const { status, answer } = await click(30, first)
    assert.deepEqual([status, got.at(-1).digest, answer.delete.length], [409, "theirs", 3])
    refuses = false
    await click(30, answer.digest)
    assert.equal(got.at(-1).digest, "newer")
    lists = list(31)
    const { digest } = await get(31)
    lists = null
    await click(31, digest)
    put(`tmp/p/${ID(30)}/later`)
    await wait(300)
    assert.deepEqual([30, 31].map(moved), [[true, true, true], [true, true, true]])
    // Nobody clicked at 32.
    all = [is(31), is(33)]
    tellAll()
    await until(() => !there(`home/moved/${ID(30)}`))
    assert.deepEqual([30, 31, 32].map(moved), [[false, false, false], [true, true, true], [true, true, true]])
    // It wasn't in the list, so it stays and he hears of it.
    assert.deepEqual([there(`tmp/p/${ID(30)}/later`), there("w/.agent/file")], [true, true])
    // Its container vanishes: whether it was deleted before nobody knows.
    putWhole("net", JSON.stringify({ containers: {} }))
    await until(() => !clicks().length)
    assert.deepEqual(moved(31), [true, true, true])
})
