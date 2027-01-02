// Sessions on other machines, through the stand-in for the program that connects to them and agent-shops of a few lines behind it.
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, putWhole } from "./world.js"

const { setMachines } = await import("../server/machines.js")
const { changeParent } = await import("../server/parents.js")
const { readHierarchy } = await import("../server/hierarchy.js")
const { ownerOf } = await import("../server/containers.js")
const { managerOf, publish, record, sessionOfId, setHierarchy, setLocks } = await import("../server/sessions.js")
const { clearMoved, readMoved, setMoved } = await import("../server/moved.js"), { readStarters } = await import("../server/starters.js")
const { streamEvents } = await import("../server/streams.js")
const PROGRAM = [process.execPath, join(import.meta.dirname, "connect.js"), at("harbour")], TIMES = { answer: 30_000, between: 15_000, pause: 300, longest: 300, end: 300 }
const until = async (test, ms = 5000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(10)
    assert.ok(test(), String(test))
}
const list = containers => putWhole("harbour", JSON.stringify({ containers })), is = (number, more) => ({ id: ID(number), name: `s${number}`, state: "idle", title: null, folder: "/w", lastActivity: 1, stateSince: 1, facts: {}, show: {}, manager: "x", ...more })

// An agent-shop: a page with its secret, and events for whoever knows that.
async function shop(secret, ...sessions) {
    const its = { secret: secret.padEnd(43, "x"), sessions, streams: new Set(), say: event => its.streams.forEach(stream => stream.write(`${JSON.stringify(event)}\n`)) }
    const server = createServer((request, response) => {
        if (request.url === "/") return response.end(`<head>\n<meta name="agent-shop-secret" content="${its.secret}">\n</head>`)
        if (request.url === "/hang") return
        if (request.headers["x-agent-shop-secret"] !== its.secret) return response.writeHead(403).end()
        its.streams.add(response.on("close", () => its.streams.delete(response)))
        response.write(`${JSON.stringify({ type: "sessions", chat: true, sessions: its.sessions })}\n`)
    }).listen(0, "127.0.0.1")
    await new Promise(resolve => server.once("listening", resolve))
    after(() => server.close() && server.closeAllConnections())
    return Object.assign(its, { port: server.address().port })
}
function page() {
    const told = [], response = Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, write: line => told.push(JSON.parse(line)) })
    streamEvents(null, response)
    return { told, close: () => response.emit("close"), of: number => told.findLast(({ session, id }) => (session?.id ?? id) === ID(number)) }
}
// What a page sees that is opened now.
const now = () => {
    const one = page()
    one.close()
    return one.told[0]
}
const seen = () => now().sessions.map(({ name, machine }) => [name, machine])
const a1 = await shop("one", is(1), is(2, { id: "../x" }), is(3, { name: null })), a2 = await shop("two", is(4)), open = page()
after(() => {
    setMachines({})
    setTimeout(process.exit, 500).unref()
})

test("the sessions of every container are on the page, with their machine, as they change", async () => {
    list({ a1: { port: a1.port }, a2: { port: a2.port } })
    setMachines({ harbour: { connect: PROGRAM } }, TIMES)
    await until(() => seen().length === 2)
    assert.deepEqual([seen().sort(), now().machines, now().chat], [[["s1", "harbour"], ["s4", "harbour"]], [{ name: "harbour", isThere: true, since: null, trouble: null, canCarry: false }], false])
    a1.say({ type: "session", session: is(1, { name: "new", machine: "other" }) })
    a1.say({ type: "session", session: is(5) })
    await until(() => open.of(5))
    assert.deepEqual([open.of(1).session.name, open.of(1).session.machine], ["new", "harbour"])
    a1.say({ type: "gone", id: ID(5) })
    await until(() => open.of(5).type === "gone")
})

test("no container takes a session from another one or from here", async () => {
    a2.say({ type: "session", session: is(1, { name: "false" }) })
    a2.say({ type: "session", session: is(6) })
    await until(() => open.of(6))
    assert.equal(open.of(1).session.name, "new")
    record(ID(6)).transcript = { lastActivity: 1, folder: "/here", errors: [], failedTests: [], calls: new Map() }
    publish(ID(6))
    a2.say({ type: "session", session: is(6, { name: "false" }) })
    a2.say({ type: "gone", id: ID(6) })
    a2.say({ type: "session", session: is(6, { name: "went there" }) })
    a2.say({ type: "session", session: is(7) })
    await until(() => open.of(7))
    assert.deepEqual([open.of(6).session.machine, seen().filter(([name]) => name === "here")], [null, [["here", null]]])
    record(ID(6)).transcript = null
    publish(ID(6))
    await until(() => open.of(6).session?.name === "went there")
    // a2 was first with the one, but the list of the machine knows better.
    a2.say({ type: "session", session: is(9, { name: "false" }) })
    await until(() => open.of(9))
    a1.say({ type: "session", session: is(9, { name: "true" }) })
    list({ a1: { port: a1.port, session: ID(9) }, a2: { port: a2.port } })
    await until(() => open.of(9).session.name === "true")
    for (const one of [a1, a2]) one.say({ type: "gone", id: ID(9) })
    await until(() => open.of(9).type === "gone")
})

test("of a container that names too much the living and the latest sessions stay", async () => {
    const many = Array.from({ length: 300 }, (_, index) => is(100 + index, { state: "ended", lastActivity: index })), big = is(50, { title: "t".repeat(3 << 20) })
    a2.say({ type: "sessions", sessions: [big, ...many, is(4)] })
    await until(() => open.of(399))
    assert.deepEqual([open.of(4).session.name, seen().filter(([, machine]) => machine).length, open.of(50), open.of(201), open.of(202).session.name], ["s4", 200, undefined, undefined, "s202"])
    a2.say({ type: "sessions", sessions: [is(4), is(7)] })
    await until(() => open.of(399).type === "gone")
})

test("who is above whom reaches over machines, by hand, by a team and by whoever started it there", async () => {
    const here = number => {
        record(ID(number)).transcript = { lastActivity: 1, folder: `/here${number}`, errors: [], failedTests: [], calls: new Map() }
        publish(ID(number))
    }, managerIs = (number, above) => until(() => open.of(number).session?.manager === (above && ID(above)))
    here(20)
    here(21)
    await managerIs(1, null)
    list({ a1: { port: a1.port, starters: { [ID(1)]: ID(20), [ID(20)]: ID(4) } }, a2: { port: a2.port } })
    await managerIs(1, 20)
    assert.equal(managerOf(ID(20)), null, "the list says nothing about a session of this machine")
    put("teams/crew.txt", `a ${ID(1)}\nb ${ID(21)}\n`)
    put("home/hierarchy.json", JSON.stringify({ teamsFolder: at("teams"), teams: { "crew.txt": ID(4) } }))
    setHierarchy(await readHierarchy())
    await Promise.all([managerIs(1, 4), managerIs(21, 4)])
    assert.deepEqual([open.of(1).session.team, sessionOfId(ID(4))], ["crew", null])
    const place = async (number, above) => {
        await changeParent(null, { writeHead() {}, end() {} }, [null, ID(number)], { manager: ID(above) })
        setHierarchy(await readHierarchy())
    }
    await place(4, 20)
    await managerIs(4, 20)
    await assert.rejects(place(20, 1), /stands above/)
    await assert.rejects(place(20, 99), /must be a known session/)
    a2.say({ type: "gone", id: ID(4) })
    await Promise.all([managerIs(21, null), managerIs(1, 20)])
    a2.say({ type: "session", session: is(4) })
    await managerIs(21, 4)
})

test("one that moves is the one here until it is away, then the one of its container, in the same place", async () => {
    for (const number of [30, 31, 32]) {
        record(ID(number)).transcript = { lastActivity: 1, folder: "/old", errors: [], failedTests: [], calls: new Map() }
        publish(ID(number))
    }
    put("home/starters.json", JSON.stringify({ [ID(30)]: ID(31), [ID(32)]: ID(30) }))
    await readStarters()
    const lock = async (...state) => {
        await (state.length ? setMoved(ID(30), ...state) : clearMoved(ID(30)))
        setLocks(await readMoved())
    }, places = () => [30, 32].map(number => managerOf(ID(number)))
    await lock("leaving", { machine: "harbour", container: "a2" })
    a1.say({ type: "session", session: is(30, { name: "false" }) })
    a1.say({ type: "session", session: is(33) })
    await until(() => open.of(33))
    assert.deepEqual([open.of(30).session.machine, open.of(30).session.show.problem, places()], [null, "This session is being moved to harbour.", [ID(31), ID(30)]])
    const before = open.told.length
    await lock("away", { machine: "harbour", container: "a2" })
    a2.say({ type: "session", session: is(30, { name: "there" }) })
    await until(() => open.of(30).session?.name === "there")
    assert.deepEqual([open.of(30).session.machine, sessionOfId(ID(30)), places()], ["harbour", null, [ID(31), ID(30)]])
    assert.ok(!open.told.slice(before).some(({ type, session, id }) => type === "gone" && id === ID(30) || session?.name === "false"))
    // Nobody else takes its place while that container isn't listed.
    await lock("away", { machine: "harbour", container: "a9" })
    await until(() => open.of(30).session.machine === null)
    assert.equal(open.of(30).session.show.problem, "This session was moved to harbour.")
    // It comes home, or its container is removed.
    await lock()
    await until(() => open.of(30).session.machine === null)
    await lock("away", { machine: "harbour", container: "a2" })
    await until(() => open.of(30).session.name === "there")
    a2.say({ type: "gone", id: ID(30) })
    a1.say({ type: "gone", id: ID(30) })
    await until(() => open.of(30).session?.show.problem === "This session was moved to harbour.")
    await lock()
    a1.say({ type: "gone", id: ID(33) })
    for (const number of [30, 31, 32]) {
        record(ID(number)).transcript = null
        publish(ID(number))
    }
    await until(() => open.of(33).type === "gone")
})

test("one that takes a request and never answers is given up", async () => {
    const { stream, head } = ownerOf(ID(1)).request({ ":method": "GET", ":path": "/hang" }, 100)
    stream.end()
    assert.equal(await head, null)
    await assert.rejects(ownerOf(ID(1)).askJson("POST", "/hang", {}, 100), { status: 502, maybe: true })
})

test("while the machine is away its sessions stay as last heard, and it catches up when it is back", async () => {
    a1.sessions = [is(1, { name: "later" })]
    a1.secret = "other".padEnd(43, "x")
    process.kill(Number(readFileSync(at("harbour.pid"), "utf8")), "SIGKILL")
    await until(() => open.told.at(-1).machines?.[0].isThere === false)
    assert.deepEqual([now().machines[0].isThere, seen().length], [false, 5])
    await until(() => open.of(1).session.name === "later")
    assert.equal(now().machines[0].isThere, true)
})

test("an agent-shop that starts again is followed again; what is removed is gone", async () => {
    a2.sessions = [is(8)]
    a2.streams.forEach(stream => stream.destroy())
    await until(() => open.of(8) && open.of(4).type === "gone")
    list({ a1: { port: a1.port } })
    await until(() => open.of(8).type === "gone")
    setMachines({})
    await until(() => open.of(1).type === "gone")
    assert.deepEqual([seen().filter(([, machine]) => machine), now().machines, open.told.at(-1).machines ?? []], [[], [], []])
})
