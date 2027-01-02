// Other machines through the stand-in for the program that connects to them.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, putWhole, there } from "./world.js"

const { onMachine, setMachines, statesOfMachines } = await import("../server/machines.js")
const CONNECT = join(import.meta.dirname, "connect.js"), TIMES = { answer: 400, between: 50, pause: 50, longest: 200, end: 300 }
const program = name => [process.execPath, CONNECT, at(name)], list = (name, containers) => putWhole(name, JSON.stringify({ containers }))
const until = async (test, ms = 5000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(10)
    assert.ok(test(), String(test))
}
const pidOf = name => Number(readFileSync(at(`${name}.pid`), "utf8")), isAlive = pid => existsSync(`/proc/${pid}`) && !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"))
const heard = new Map() // name: the machine, as the listener got it
onMachine(machine => heard.set(machine.name, machine))
const state = name => statesOfMachines().find(machine => machine.name === name), use = (...names) => setMachines(Object.fromEntries(names.map(name => [name, { connect: program(name) }])), TIMES)
after(() => {
    setMachines({})
    setTimeout(process.exit, 500).unref()
})

test("the containers of a machine come at once and with each change, but no name or id of another form", async () => {
    putWhole("harbour", JSON.stringify({ containers: { a1: { port: 1, session: ID(2), starters: { [ID(2)]: ID(1), x: ID(1) } }, "../b": { port: 1 }, A: { port: 1 } }, wrong: [null, 5, { name: "a3", session: "x", starters: null }] }))
    use("harbour")
    assert.deepEqual(state("harbour"), { name: "harbour", isThere: false, since: null, trouble: null, canCarry: false })
    await until(() => state("harbour").isThere)
    assert.deepEqual([...heard.get("harbour").containers], [["a1", { session: ID(2), starters: { [ID(2)]: ID(1) } }], ["a3", { session: null, starters: {} }]])
    list("harbour", { a1: { port: 1 }, a2: { port: 1 } })
    await until(() => heard.get("harbour").containers.size === 2)
})

test("one that ends, or doesn't answer any more, is away with the reason, keeps what was heard, and comes back by itself", async () => {
    for (const [signal, reason] of [["SIGKILL", /^The program that connects to it has ended \(SIGKILL\)\.$/], ["SIGSTOP", /^It hasn't answered for 0\.4 s\.$/]]) {
        const pid = pidOf("harbour")
        process.kill(pid, signal)
        await until(() => !state("harbour").isThere)
        assert.match(state("harbour").trouble, reason)
        assert.ok(Date.now() - state("harbour").since < 1000 && heard.get("harbour").containers.size === 2)
        await until(() => state("harbour").isThere && pidOf("harbour") !== pid && !isAlive(pid))
    }
})

test("a change of the settings counts at once, and leaves alone what stays the same", async () => {
    list("lake", { c1: { port: 1 } })
    const pid = pidOf("harbour")
    setMachines({ lake: { connect: program("lake") }, harbour: { connect: program("harbour"), carry: ["x"] }, none: {}, wrong: { connect: [at("missing")] }, worse: { connect: ["\0"] } }, TIMES)
    await until(() => state("lake").isThere && state("wrong").trouble && state("worse").trouble)
    assert.deepEqual([statesOfMachines().map(({ name }) => name), pidOf("harbour"), state("harbour").isThere], [["lake", "harbour", "none", "wrong", "worse"], pid, true])
    assert.match(state("none").trouble, /must name the program/)
    assert.match(state("wrong").trouble, /missing can't be started: .*ENOENT/)
    use("lake")
    assert.deepEqual(statesOfMachines().map(({ name }) => name), ["lake"])
    await until(() => !isAlive(pid))
})

test("large answers, many small ones and a stream that stays open go side by side", async () => {
    let isClosed = false
    const service = createServer((request, response) => request.url === "/large" ? response.end(Buffer.alloc(40 << 20)) : request.url === "/open" ? response.on("close", () => { isClosed = true }).write("first\n") : request.pipe(response.writeHead(201))).listen(0, "127.0.0.1")
    await new Promise(resolve => service.once("listening", resolve))
    list("lake", { c1: { port: service.address().port } })
    const ask = async (path, body) => {
        const { stream, head, body: answer } = heard.get("lake").ask({ ":path": path, ":method": body ? "POST" : "GET", "x-container": "c1", "x-port": "9000" })
        let size = 0
        if (body) stream.end(body)
        const { ":status": status } = await head
        // Nothing is lost when nobody reads it at once.
        await wait(50)
        for await (const chunk of answer) {
            size += chunk.length
            if (path === "/open") break
        }
        return [status, size]
    }
    const answers = await Promise.all([ask("/large"), ask("/open"), ask("/x", "y".repeat(3 << 20)), ...Array.from({ length: 60 }, () => ask("/x", "hi"))])
    assert.deepEqual(answers.slice(0, 4), [[200, 40 << 20], [200, 6], [201, 3 << 20], [201, 2]])
    assert.ok(answers.slice(3).every(([status, size]) => status === 201 && size === 2))
    await until(() => isClosed)
    service.close()
    service.closeAllConnections()
})

test("a program that never ends a line, or never sends its list, is away with the reason", async () => {
    const babble = ["sh", "-c", "head -c 200000 /dev/zero | tr '\\0' e >&2; sleep 9"], mute = [process.execPath, "-e", 'require("http2").createServer().emit("connection", require("stream").Duplex.from({ readable: process.stdin, writable: process.stdout }))']
    setMachines({ babble: { connect: babble }, mute: { connect: mute } }, { ...TIMES, answer: 700 })
    await until(() => state("babble").trouble && state("mute").trouble)
    assert.match(state("babble").trouble, /a line of it is too long/)
    assert.match(state("mute").trouble, /hasn't sent its list of containers for 0\.7 s/)
})

test("the program ends with the service, however that ends", async () => {
    list("bay", {})
    rmSync(at("bay.pid"), { force: true })
    const service = spawn(process.execPath, ["--input-type=module", "-e", `import { setMachines } from ${JSON.stringify(join(import.meta.dirname, "../server/machines.js"))}; setMachines({ bay: { connect: ${JSON.stringify(program("bay"))} } })`], { stdio: "ignore" })
    await until(() => there("bay.pid") && readFileSync(at("bay.pid"), "utf8"))
    service.kill("SIGKILL")
    await until(() => !isAlive(pidOf("bay")))
})
