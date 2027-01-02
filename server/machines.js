// Other machines whose sessions this page shows, too. The owner names a program for each (settings.json) that carries HTTP/2 over its
// standard input and output to a relay there; behind that, every container has an agent-shop of its own. Started once and kept.
import { spawn } from "node:child_process"
import { connect } from "node:http2"
import { uptime } from "node:os"
import { PassThrough, pipeline } from "node:stream"
import { setTimeout as wait } from "node:timers/promises"
import { lineTo } from "./line-to.js"
import { linesOf } from "./lines-of.js"
import { Refusal } from "./requests.js"
import { parse } from "./tail.js"

// How long it may take to answer a PING, when the next one follows, the first and the longest pause before it is started again, and how
// long it may take to end. gone: a container that isn't listed for so long doesn't come any more. look: how often it is asked whether this
// computer has slept; afterwards the pause stays the first one for so long as `quick`, because the network needs a moment.
const TIMES = { answer: 30_000, between: 15_000, pause: 1000, longest: 60_000, end: 5000, gone: 60_000, look: 3000, quick: 60_000 }
const HAS_SLEPT = "This computer has slept, so it is connected anew."
const ASLEEP = 5000 // A shorter sleep leaves a line alone.
// How long this computer has slept since it was started. The timers stand still meanwhile, this clock doesn't, and nobody can set it.
const sleptFor = () => uptime() * 1000 - performance.now()
const WINDOW = 1 << 20
const WHOLE_WINDOW = 16 << 20
const MEMORY = 256 // MB; with the 10 of Node a large file beside some small answers breaks the connection
const CONTAINER = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isId = id => typeof id === "string" && SESSION.test(id)
const LONGEST_LIST = 8 << 20
const LONGEST_LINE = 64 << 10
const LONGEST_SAID = 300
const MOST_SAID = 20 // lines for the log between two answers to a PING
const SAID_WITHIN = 100

const machines = new Map() // name: Machine
let carriers = new Map() // name: the program that carries sessions there and back
export const carryOf = name => carriers.get(name) ?? null
const listeners = new Set()
const tell = machine => listeners.forEach(listener => listener(machine))
// Called with the machine whenever it comes, goes or has other containers.
export const onMachine = listener => listeners.add(listener)
// As the page sees them. since: when one that is away was heard last, or null. Without a trouble it is being connected for the first time.
// canCarry: whether a program is named that carries sessions there and back.
export const statesOfMachines = () => [...machines.values()].map(({ name, isThere, since, trouble }) => ({ name, isThere, since, trouble, canCarry: carriers.has(name) }))

const late = (time, value) => wait(time, value, { ref: false })
const isCommand = command => Array.isArray(command) && command.length > 0 && command.every(word => typeof word === "string")

class Machine {
    isThere = false
    since = null
    containers = new Map() // name: {session: whom it was made for, starters: session: who started it}, as last heard, also while the machine is away
    constructor(name, command, times) {
        Object.assign(this, { name, command, times })
        this.ended = new Promise(resolve => { this.end = resolve })
        this.untilWoken()
        this.keep()
    }
    untilWoken() {
        this.woken = new Promise(resolve => { this.goOn = resolve })
    }
    // This computer has slept: the old line is dead, whether it shows that yet or not.
    wake() {
        this.quickUntil = performance.now() + this.times.quick
        this.goOn(HAS_SLEPT)
        this.untilWoken()
    }
    get isKept() {
        return machines.get(this.name) === this
    }
    get trouble() {
        return this.isThere ? null : [this.reason, this.said].filter(Boolean).join(" ") || null
    }
    async keep() {
        if (!isCommand(this.command)) return this.leave('settings.json must name the program that connects to it as a list of words, "connect".')
        let isOver = false, pause = this.times.pause
        this.ended.then(() => { isOver = true })
        while (!isOver) {
            await this.run().catch(({ message }) => this.leave(`${this.command[0]} can't be started: ${message}.`))
            // One that held for a while may be back at once.
            if (this.isSteady || performance.now() < this.quickUntil) pause = this.times.pause
            if (await Promise.race([late(pause), this.ended, this.woken])) pause = this.times.pause
            pause = Math.min(2 * pause, this.times.longest)
        }
    }
    leave(reason) {
        Object.assign(this, { isThere: false, reason, ...this.isThere && { since: Date.now() } })
        tell(this)
    }

    // One life of the program. Each of these ends only with the reason why it is over.
    async run() {
        this.isSteady = false
        this.lines = 0
        const [program, ...given] = this.command, child = spawn(program, given)
        const over = new Promise(resolve => {
            child.on("error", ({ message }) => resolve(`${program} can't be started: ${message}.`))
            child.on("exit", (status, signal) => resolve(`The program that connects to it has ended (${signal ?? status}).`))
        })
        const babbles = new Promise(resolve => this.listen(child.stderr).catch(({ message }) => resolve(`What it says can't be read: ${message}.`)))
        const line = lineTo(child), connection = connect("http://127.0.0.1", { createConnection: () => line, maxSessionMemory: MEMORY, settings: { enablePush: false, initialWindowSize: WINDOW } })
        connection.once("connect", () => connection.setLocalWindowSize(WHOLE_WINDOW))
        const broken = new Promise(resolve => {
            connection.on("error", ({ message }) => resolve(`The connection broke: ${message}.`))
            connection.on("close", () => resolve("The connection was closed."))
        })
        this.connection = connection
        const reason = await Promise.race([this.ended, this.woken, over, broken, babbles, this.ping(connection), this.list(), this.follow(connection).then(() => "Its list of containers ended.", ({ message }) => `Its list of containers can't be read: ${message}.`)])
        this.connection = null
        // That the program has ended by itself says more than what broke with it.
        const end = await Promise.race([over, late(SAID_WITHIN, null)])
        if (end && reason !== end) console.error(`${this.name}: ${reason}`)
        line.destroy()
        // Over a dead line it would wait for an answer to its goodbye.
        if (reason === HAS_SLEPT) child.kill()
        reason ? this.leave(end ?? reason) : this.isThere = false
        const timer = setTimeout(() => child.kill("SIGKILL"), this.times.end)
        await over
        clearTimeout(timer)
    }
    async listen(stream) {
        for await (const line of linesOf(stream, LONGEST_LINE)) {
            const said = line.replace(/\p{Cc}/gu, " ").trim().slice(0, LONGEST_SAID)
            if (!said || this.lines++ >= MOST_SAID) continue
            console.error(`${this.name}: ${said}`)
            this.said = said
            if (!this.isThere) tell(this)
        }
    }
    async ping(connection) {
        while (!connection.destroyed) {
            const answer = new Promise(resolve => connection.ping(error => resolve(error ? "The connection was closed." : null)))
            const reason = await Promise.race([answer, late(this.times.answer, `It hasn't answered for ${this.times.answer / 1000} s.`)])
            if (reason) return reason
            this.lines = 0
            await late(this.times.between)
            if (!connection.destroyed) this.isSteady = true
        }
        return "The connection was closed."
    }
    // Answers only when the first list doesn't come.
    async list() {
        await late(this.times.answer)
        return this.isThere ? new Promise(() => {}) : `It hasn't sent its list of containers for ${this.times.answer / 1000} s.`
    }
    async follow(connection) {
        const { head, body } = this.ask({ ":path": "/containers" }), { ":status": status } = await head ?? {}
        if (status !== 200) throw new Error(`the answer was ${status ?? "none"}`)
        let before = null
        for await (const line of linesOf(body, LONGEST_LIST)) {
            if (line === before) continue
            before = line
            const { containers } = await parse(line) ?? {}
            if (connection !== this.connection) return
            if (!Array.isArray(containers)) throw new Error("it isn't a list")
            this.containers = new Map(containers.filter(one => typeof one?.name === "string" && CONTAINER.test(one.name)).map(({ name, session, starters }) => [name, {
                session: isId(session) ? session : null,
                starters: Object.fromEntries(Object.entries(starters ?? {}).filter(pair => pair.every(isId))),
            }]))
            Object.assign(this, { isThere: true, since: null, reason: null, said: null })
            tell(this)
        }
    }
    // A request: {stream: where its body goes, head: the headers of the answer or null, body: that of the answer}. An error ends them, and
    // whoever reads the body sees that.
    ask(headers) {
        if (!this.connection || this.connection.closed || this.connection.destroyed) throw new Refusal(502, `${this.name} can't be reached now.`)
        const stream = this.connection.request(headers)
        stream.on("error", () => {})
        // Read at once: Node throws an answer away that is complete before anybody has begun with it, as most small ones are.
        const body = pipeline(stream, new PassThrough(), () => {}).on("error", () => {})
        return { stream, body, head: new Promise(resolve => stream.once("response", resolve).once("close", () => resolve(null))) }
    }
}

let looking = null, asleep = 0
// Only while there is a machine. slept: a clock like sleptFor.
function lookForSleep({ look, slept = sleptFor }) {
    // New settings in the moment of waking up don't hide the sleep.
    if (!looking) asleep = slept()
    clearInterval(looking)
    looking = machines.size ? setInterval(() => {
        const before = asleep
        asleep = slept()
        if (asleep - before > ASLEEP) for (const machine of machines.values()) machine.wake()
    }, look).unref() : null
}

// By `machines` of the settings, which count at once. One whose program stays the same isn't disturbed.
export function setMachines(wanted, times = TIMES) {
    const before = new Map(machines)
    carriers = new Map(Object.entries(wanted ?? {}).filter(([, its]) => isCommand(its?.carry)).map(([name, { carry }]) => [name, carry]))
    machines.clear()
    for (const [name, its] of Object.entries(wanted ?? {})) {
        const old = before.get(name), isSame = old && JSON.stringify(its?.connect) === JSON.stringify(old.command)
        machines.set(name, isSame ? old : new Machine(name, its?.connect, times))
        if (isSame) before.delete(name)
    }
    for (const machine of before.values()) machine.end()
    lookForSleep({ ...TIMES, ...times })
    for (const machine of [...before.values(), ...machines.values()]) tell(machine)
}
