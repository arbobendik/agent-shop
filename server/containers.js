// The sessions on other machines. Every container there has an agent-shop of its own, whose event stream is followed here. The page gets
// them through streams.js: what listens to sessions.js acts on this machine, and must never take one of theirs for one of its own.
import { setTimeout as wait } from "node:timers/promises"
import { linesOf } from "./lines-of.js"
import { onMachine, statesOfMachines } from "./machines.js"
import { SECRET_HEADER } from "./requests.js"
import { elsewhere, known, onChange, onHierarchy, placeOf, publishAll } from "./sessions.js"
import { parse } from "./tail.js"

const PAUSE = 1000
const LONGEST_PAUSE = 15_000
const LONGEST_LINE = 4 << 20
// Of each container: what is beyond it is left out, the ended and oldest sessions first.
const MOST_SESSIONS = 200
const MOST_TEXT = 2 << 20
// ms; one that says much must keep neither this service nor the pages busy.
const BUNDLED = 50
const BETWEEN = 500
const SECRET = /<meta name="agent-shop-secret" content="([\w-]{43})">/
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
// A container isn't trusted: a session without these would stop the whole page.
const isSession = session => typeof session?.id === "string" && SESSION.test(session.id) && ["name", "state"].every(name => typeof session[name] === "string")
    && [session.title, session.folder].every(text => text === null || typeof text === "string")
    && [session.lastActivity, session.stateSince].every(Number.isFinite) && [session.facts, session.show].every(part => part && typeof part === "object")

const isEnded = ({ state }) => state === "ended"
const byWeight = (a, b) => isEnded(a) - isEnded(b) || b.lastActivity - a.lastActivity

const containers = new Map() // machine: its containers by name
const owners = new Map() // session: the container it belongs to. Whoever named it first keeps it.
const shown = new Map() // session: {session, text}, as the pages have it
const listeners = new Set()
const tell = message => listeners.forEach(listener => listener(message))
let states = "[]"

export const sessionsThere = () => [...shown.values()].map(({ session }) => session)
// Called with what the pages are to hear.
export function onThere(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

class Container {
    sessions = new Map() // as last heard, also while the machine is away
    heard = 0 // how much text these are at most
    constructor(machine, name) {
        Object.assign(this, { machine, name })
        this.keep()
    }
    async keep() {
        for (let pause = PAUSE, said = null; !this.isOver; pause = Math.min(2 * pause, LONGEST_PAUSE)) {
            if (!this.machine.isThere) await new Promise(resolve => { this.wake = resolve })
            if (this.isOver) return
            const begun = Date.now()
            const reason = await this.follow().then(() => "it ended", ({ message }) => message)
            if (this.isOver) return
            // One that held for a while may be back at once.
            if (Date.now() - begun > LONGEST_PAUSE) [pause, said] = [PAUSE, null]
            if (reason !== said) console.error(`${this.machine.name}, ${this.name}: its events can't be followed: ${reason.replace(/\p{Cc}/gu, " ")}.`)
            said = reason
            await wait(pause, null, { ref: false })
        }
    }
    listed() {
        return this.machine.containers.get(this.name) ?? { session: null, starters: {} }
    }
    // The sessions that the list of the machine says are its own.
    named() {
        const { session, starters } = this.listed()
        return [session, ...Object.keys(starters)].filter(Boolean)
    }
    end() {
        this.isOver = true
        this.stream?.destroy()
        this.wake?.()
    }
    async ask(path, headers) {
        const { head, body } = this.machine.ask({ ":path": path, "x-container": this.name, "x-port": "9000", ...headers }), { ":status": status } = await head ?? {}
        if (status !== 200) throw new Error(`the answer to ${path} was ${status ?? "none"}`)
        return body
    }
    async secret() {
        for await (const line of linesOf(await this.ask("/"), LONGEST_LINE)) if (SECRET.test(line)) return line.match(SECRET)[1]
        throw new Error("its page has no secret")
    }
    async follow() {
        this.stream = await this.ask("/api/events", { [SECRET_HEADER]: await this.secret() })
        if (this.isOver) return this.stream.destroy()
        for await (const line of linesOf(this.stream, LONGEST_LINE)) this.hear(await parse(line) ?? {}, line.length)
    }
    hear({ type, id, session, sessions }, length) {
        if (type === "sessions" && Array.isArray(sessions)) this.sessions = new Map(sessions.filter(isSession).map(session => [session.id, session]))
        else if (type === "session" && isSession(session)) this.sessions.set(session.id, session)
        else if (type === "gone") this.sessions.delete(id)
        else return
        this.heard += length
        // Not with each change: this looks through all of them.
        if (this.heard > 2 * MOST_TEXT || this.sessions.size > 2 * MOST_SESSIONS) this.trim()
        updateSoon()
    }
    trim() {
        if (this.heard <= MOST_TEXT && this.sessions.size <= MOST_SESSIONS) return
        this.heard = 0
        const fits = session => {
            const { length } = JSON.stringify(session), isIn = this.heard + length <= MOST_TEXT
            if (isIn) this.heard += length
            return isIn
        }
        this.sessions = new Map([...this.sessions.values()].sort(byWeight).slice(0, MOST_SESSIONS).filter(fits).map(session => [session.id, session]))
    }
}

// One that is known here is the one here, whatever a container says: in the middle of a move both sides have it. And one that the list of
// the machine names for a container belongs to that one, whoever else claims it.
function update() {
    const all = [...containers.values()].flatMap(its => [...its.values()]), listed = new Map(all.flatMap(container => container.named().map(id => [id, container])))
    for (const container of all) container.trim()
    for (const [id, owner] of owners) if (owner.isOver || !owner.sessions.has(id) || (listed.get(id) ?? owner) !== owner) owners.delete(id)
    for (const container of all) for (const id of container.sessions.keys()) if (!owners.has(id) && (listed.get(id) ?? container) === container) owners.set(id, container)
    const before = JSON.stringify([...elsewhere])
    elsewhere.clear()
    for (const [id, owner] of owners) elsewhere.set(id, owner.listed().starters[id] ?? null)
    // Whoever is above or below one of them here.
    if (JSON.stringify([...elsewhere]) !== before) publishAll()
    for (const id of new Set([...shown.keys(), ...owners.keys()])) show(id)
}
let isDue = false, last = 0
function updateSoon() {
    if (!isDue) setTimeout(() => {
        isDue = false
        last = Date.now()
        update()
    }, Math.max(BUNDLED, last + BETWEEN - Date.now()))
    isDue = true
}
function show(id) {
    const owner = known(id) ? null : owners.get(id), session = owner && { ...owner.sessions.get(id), machine: owner.machine.name, ...placeOf(id) }, text = JSON.stringify(session)
    if (!owner) return shown.delete(id) && !known(id) && tell({ type: "gone", id })
    if (text === shown.get(id)?.text) return
    shown.set(id, { session, text })
    tell({ type: "session", session })
}

onMachine(machine => {
    const wanted = machine.isKept ? machine.containers : new Map(), its = containers.get(machine) ?? new Map()
    for (const [name, container] of its) if (!wanted.has(name)) {
        container.end()
        its.delete(name)
    }
    for (const name of wanted.keys()) if (!its.has(name)) its.set(name, new Container(machine, name))
    machine.isKept ? containers.set(machine, its) : containers.delete(machine)
    if (machine.isThere) for (const container of its.values()) container.wake?.()
    const now = JSON.stringify(statesOfMachines())
    if (now !== states) tell({ type: "machines", machines: statesOfMachines() })
    states = now
    updateSoon()
})
onHierarchy(updateSoon)
// One that went here can be there.
onChange(({ type }) => ["session", "gone"].includes(type) && updateSoon())
