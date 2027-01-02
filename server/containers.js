// The sessions on other machines. Every container there has an agent-shop of its own, whose event stream is followed here. The page gets
// them through streams.js: what listens to sessions.js acts on this machine, and must never take one of theirs for one of its own.
import { createHash } from "node:crypto"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { setTimeout as wait } from "node:timers/promises"
import { FRAMES_PORT } from "./config.js"
import { linesOf } from "./lines-of.js"
import { onMachine, statesOfMachines } from "./machines.js"
import { Refusal, SECRET_HEADER } from "./requests.js"
import { elsewhere, known, lockedIds, lockOf, onChange, onHierarchy, onLocks, placeOf, publishAll, shownJob } from "./sessions.js"
import { parse } from "./tail.js"
import { eventFrom } from "./there-events.js"

const PAUSE = 1000
const LONGEST_PAUSE = 15_000
const LONGEST_LINE = 4 << 20
// Of each container: what is beyond it is left out, the ended and oldest sessions first.
const MOST_SESSIONS = 200
const MOST_TEXT = 2 << 20
// ms; one that says much must keep neither this service nor the pages busy.
const BUNDLED = 50
const BETWEEN = 500
// How much of its events is read, in bytes per second, and how long it may be ahead of that. Small ones count as much as they cost a page.
const PACE = 2 << 20
const LEAST_COST = 1 << 10
const AHEAD = 4000
const MOST_IDS = 5000
// A browser has few connections to this service: one that says nothing for a while is given up, and none is kept for ever.
const PATIENCE = 30_000
const LONGEST_ANSWER = 300_000
// Chats and files that it may open on the page within a minute; he opens them with clicks.
const MOST_OPENED = 30
const OPENS_NOTHING = ["change", "select", "close"]
// Entries of conversations that go to the pages within this time; what is beyond it is fetched together afterwards.
const MOST_ENTRIES = 100
const ENTRIES_WITHIN = 10_000
const NOTHING = JSON.stringify({ sessions: [], files: [] })
const SECRET = /<meta name="agent-shop-secret" content="([\w-]{43})">/
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
// A container isn't trusted: a session without these would stop the whole page.
const isId = id => typeof id === "string" && SESSION.test(id)
const isSession = session => isId(session?.id) && ["name", "state"].every(name => typeof session[name] === "string")
    && [session.title, session.folder].every(text => text === null || typeof text === "string")
    && [session.lastActivity, session.stateSince].every(Number.isFinite) && [session.facts, session.show].every(part => part && typeof part === "object")

const isEnded = ({ state }) => state === "ended"
// Sessions that something here waits for; they and those that are being moved are never left out.
export const needed = new Set()
const isNeeded = ({ id }) => needed.has(id) || shownJob(id) !== null
const byWeight = (a, b) => isNeeded(b) - isNeeded(a) || isEnded(a) - isEnded(b) || b.lastActivity - a.lastActivity

const containers = new Map() // machine: its containers by name
const owners = new Map() // session: the container it belongs to. Whoever named it first keeps it.
const shown = new Map() // session: {session, text}, as the pages have it
const listeners = new Set()
const tell = message => listeners.forEach(listener => listener(message))
let states = "[]"
const all = () => [...containers.values()].flatMap(its => [...its.values()])

// What is known here under an id: a session, and whatever main.js adds.
let isHere = known
export const setHere = test => isHere = test
// The container that an id belongs to, of a session or of whatever it has named; null for everything else.
export const ownerOf = id => isHere(id) ? null : owners.get(id) ?? all().find(({ ids }) => ids.has(id)) ?? null
// Called whenever something there may have changed, also when a container is heard again with nothing new.
const lookers = new Set()
export const onLook = looker => lookers.add(looker)
// The container of a session that was in this one: null when it is gone, undefined while nobody can say.
export function findThere({ id, machine, container }) {
    const owner = ownerOf(id), its = owner instanceof Container ? heardNow(owner) : containerAt(machine, container)
    return its && !its.everyone.has(id) ? null : its
}
export const containerNamed = (machine, name) => all().find(one => one.machine.name === machine && one.name === name)
// The container of this name, in the same way.
export function containerAt(machine, name) {
    const its = containerNamed(machine, name)
    if (!its) return [...containers.keys()].some(({ name, isThere }) => name === machine && isThere) ? null : undefined
    return heardNow(its)
}
// Whether the list of a machine names a container; null while that machine is away.
function isListed(machine, name) {
    const its = [...containers.keys()].find(one => one.name === machine)
    return its?.isThere ? its.containers.has(name) : null
}
// A session that left for a container: {machine, container}, or null.
function goalOf(id) {
    const { state, machine, container } = lockOf(id) ?? {}
    return ["leaving", "away"].includes(state) && machine && container ? { machine, container } : null
}
const unlisted = new Map() // machine and name of a container that a session was moved to: since when that machine is there without it
function noteUnlisted() {
    const now = new Set()
    for (const { machine, container } of lockedIds().map(goalOf).filter(Boolean)) {
        const key = `${machine} ${container}`
        if (isListed(machine, container) !== false) continue
        now.add(key)
        if (!unlisted.has(key)) {
            unlisted.set(key, Date.now())
            setTimeout(updateSoon, goneAfter(machine)).unref()
        }
    }
    for (const key of unlisted.keys()) if (!now.has(key)) unlisted.delete(key)
}
export const goneAfter = machine => [...containers.keys()].find(({ name }) => name === machine).times.gone
// Whether a session that left from here is nowhere any more, as far as the lists say: its container isn't in that of its machine
// for a while, and no other one has it. null while its machine can't be asked.
export function isGone(id) {
    const goal = goalOf(id)
    if (!goal || elsewhere.has(id)) return false
    const { machine, container } = goal, isThere = isListed(machine, container)
    return isThere === null ? null : !isThere && Date.now() - unlisted.get(`${machine} ${container}`) >= goneAfter(machine)
}
const heardNow = container => container.machine.isThere && container.number !== null ? container : undefined
// The container whose frames have this address, or null.
export const frameOwner = host => all().find(({ frames }) => host === `${frames}.localhost:${FRAMES_PORT}`) ?? null
// Called with every batch of a container, as it changes, and the container.
const batchListeners = new Set()
export const onBatchThere = listener => batchListeners.add(listener)
// Called with what a container says of a conversation or a file that is shown, and the container.
const seenListeners = new Set()
export const onSeenThere = listener => seenListeners.add(listener)

export const sessionsThere = () => [...shown.values()].map(({ session }) => session)
// Called with what the pages are to hear.
export function onThere(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

class Container {
    sessions = new Map() // as last heard, also while the machine is away
    everyone = new Set() // the ids of all its sessions, also of those that `trim` leaves out
    heard = 0 // how much text these are at most
    batches = new Map()
    ids = new Set() // of its panels, jobs, batches and answers, the latest last
    secret = null // while its events are followed
    paidUntil = 0
    number = null // of the stream of its events, there
    views = NOTHING // what the pages show of it, and what it knows of that
    toldViews = NOTHING
    isBehind = false // whether pages show conversations that were not followed for a while
    files = new Map() // path: what it said last of a shown file
    constructor(machine, name) {
        // A name of its own under .localhost for its frames, the same after every start.
        const frames = `${name}-${createHash("sha256").update(machine.name).digest("hex").slice(0, 6)}`
        Object.assign(this, { machine, name, frames })
        this.keep()
    }
    async keep() {
        for (let pause = PAUSE, said = null; !this.isOver; pause = Math.min(2 * pause, LONGEST_PAUSE)) {
            if (!this.machine.isThere) await new Promise(resolve => { this.wake = resolve })
            if (this.isOver) return
            const begun = Date.now()
            const reason = await this.follow().then(() => "it ended", ({ message }) => message)
            Object.assign(this, { secret: null, number: null })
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
    // A request to its agent-shop, as machines.js gives it.
    request(headers, patience = PATIENCE) {
        if (this.machine.isThere && !this.secret) throw new Refusal(502, `The agent-shop of ${this.name} on ${this.machine.name} doesn't answer now.`)
        const asked = this.machine.ask({ "x-container": this.name, "x-port": "9000", [SECRET_HEADER]: this.secret, ...headers }), giveUp = () => asked.stream.close()
        asked.stream.setTimeout(patience, giveUp)
        const timer = setTimeout(giveUp, Math.max(patience, LONGEST_ANSWER)).unref()
        asked.stream.once("close", () => clearTimeout(timer))
        return asked
    }
    // body: an object, or the request of a page whose body goes on as it comes. Answers {status, answer}.
    async askJson(method, path, body = {}, patience = PATIENCE) {
        const { stream, head, body: answer } = this.request({ ":method": method, ":path": path, "content-type": "application/json" }, patience)
        // Node ends a request of these kinds at once, and a body would break it off.
        if (["GET", "DELETE"].includes(method)) stream.end()
        else pipeline(body instanceof Readable ? body : [JSON.stringify(body)], stream).catch(() => stream.close())
        const { ":status": status } = await head ?? this.fails("didn't answer", true)
        let text = ""
        const isWhole = await (async () => {
            for await (const chunk of answer.setEncoding("utf8")) if ((text += chunk).length > LONGEST_LINE) return false
            return true
        })().then(isWhole => isWhole, () => false)
        const said = isWhole ? await parse(text).then(said => said, () => null) : null
        return said && typeof said === "object" ? { status, answer: said } : this.fails("gave an answer that can't be read", true)
    }
    // maybe: what was asked for can have been done.
    fails(how, maybe = false) {
        throw Object.assign(new Refusal(502, `${this.machine.name} ${how}.`), { maybe })
    }
    urlOf = panel => `http://${this.frames}.localhost:${FRAMES_PORT}/panel/${panel}`
    nameOf = path => `${[...this.sessions.keys()].find(id => owners.get(id) === this)}:${path}`
    mayName = id => isId(id) && !known(id) && (owners.get(id) ?? this) === this
    claims = id => {
        if (!this.mayName(id) || isHere(id) || all().some(other => other !== this && other.ids.has(id))) return false
        this.ids.delete(id)
        this.ids.add(id)
        if (this.ids.size > MOST_IDS) this.ids.delete(this.ids.values().next().value)
        return true
    }
    async readSecret() {
        for await (const line of linesOf(await this.ask("/"), LONGEST_LINE)) if (SECRET.test(line)) return line.match(SECRET)[1]
        throw new Error("its page has no secret")
    }
    async follow() {
        const secret = await this.readSecret()
        this.stream = await this.ask("/api/events", { [SECRET_HEADER]: secret })
        if (this.isOver) return this.stream.destroy()
        this.secret = secret
        for await (const line of linesOf(this.stream, LONGEST_LINE)) {
            this.hear(await parse(line) ?? {}, line.length)
            this.paidUntil = Math.max(this.paidUntil, Date.now()) + Math.max(line.length, LEAST_COST) * 1000 / PACE
            if (this.paidUntil > Date.now() + AHEAD) await wait(this.paidUntil - Date.now() - AHEAD)
        }
    }
    hear(event, length) {
        const { type, id, session, sessions, batch } = event
        if (type === "batch") this.hearBatch(batch)
        if (type === "sessions" && this.number !== event.stream) {
            Object.assign(this, { number: event.stream, toldViews: NOTHING })
            this.isBehind = this.views !== NOTHING
            this.tellViews()
        }
        if (type === "sessions") this.hearBatches(Array.isArray(event.batches) ? event.batches : [])
        if (type === "sessions" && Array.isArray(sessions)) this.everyone = new Set(sessions.filter(isSession).map(({ id }) => id))
        if (type === "session" && isSession(session) && this.everyone.size < MOST_IDS) this.everyone.add(session.id)
        if (type === "gone") this.everyone.delete(id)
        if (type === "sessions" && Array.isArray(sessions)) this.sessions = new Map(sessions.filter(isSession).map(session => [session.id, this.withJob(session)]))
        else if (type === "session" && isSession(session)) this.sessions.set(session.id, this.withJob(session))
        else if (type === "gone") this.sessions.delete(id)
        else if (type === "entry" && ownerOf(id) === this || type === "file" && (event.id === undefined || this.claims(event.id))) this.hearSeen(event)
        else {
            const told = eventFrom(event, this)
            return told && this.mayTell(told) && tell(told)
        }
        this.heard += length
        // Not with each change: this looks through all of them.
        if (this.heard > 2 * MOST_TEXT || this.sessions.size > 2 * MOST_SESSIONS) this.trim()
        updateSoon()
    }
    // Its job counts only as one of its own, which he can answer.
    withJob = session => session.job && !this.claims(session.job.id) ? { ...session, job: null } : session
    opened = [] // when
    mayTell({ type, tile }) {
        if (type !== "opened" && (type !== "tile" || OPENS_NOTHING.includes(tile?.kind))) return true
        this.opened = this.opened.filter(at => Date.now() - at < 60_000)
        return this.opened.length < MOST_OPENED && this.opened.push(Date.now())
    }
    hearSeen(event) {
        if (event.type === "entry" && !this.mayShow()) return
        if (event.type === "file" && (this.files.has(event.path) || JSON.parse(this.views).files.includes(event.path))) this.files.set(event.path, event)
        seenListeners.forEach(listener => listener(event, this))
    }
    // The pages that show its conversations fetch what they haven't heard of.
    tellMissed() {
        seenListeners.forEach(listener => listener({ type: "missed" }, this))
    }
    mayShow() {
        if (!this.entries) setTimeout(() => {
            if (this.entries > MOST_ENTRIES) this.tellMissed()
            this.entries = 0
        }, ENTRIES_WITHIN).unref()
        this.entries = (this.entries ?? 0) + 1
        return this.entries <= MOST_ENTRIES
    }
    // {sessions: ids, files: paths} that the pages show now.
    show(views) {
        this.views = JSON.stringify(views)
        this.tellViews()
    }
    // One after the other, so that the last one counts; again when it is followed anew.
    async tellViews() {
        if (this.isTelling) return
        this.isTelling = true
        while (Number.isInteger(this.number) && this.toldViews !== this.views) {
            const { views, number, stream } = this
            const isDone = await this.askJson("POST", `/api/streams/${number}/views`, JSON.parse(views)).then(({ status }) => status === 200, () => false)
            // One that starts again counts its streams from the beginning, so the number can be the same.
            if (isDone && stream === this.stream) this.hasTold(views)
            if (!isDone) await wait(PAUSE, null, { ref: false })
        }
        this.isTelling = false
    }
    hasTold(views) {
        this.toldViews = views
        // Only now: until then it would say nothing anew of a file that is opened again.
        for (const path of this.files.keys()) if (!JSON.parse(views).files.includes(path)) this.files.delete(path)
        if (this.isBehind) this.tellMissed()
        this.isBehind = false
    }
    hearBatches(batches) {
        for (const id of this.batches.keys()) if (!batches.some(batch => batch?.id === id)) this.hearBatch({ id, isGone: true })
        batches.forEach(batch => this.hearBatch(batch))
    }
    hearBatch(batch) {
        if (!this.claims(batch?.id)) return
        batch.isGone ? this.batches.delete(batch.id) : this.batches.set(batch.id, batch)
        batchListeners.forEach(listener => listener(batch, this))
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

// A session that was moved away from here can only be in the container that its lock names, also while that one isn't listed.
function canHave({ machine, name }, id) {
    const lock = lockOf(id)
    return lock?.state !== "away" || (lock.machine ?? machine.name) === machine.name && (lock.container ?? name) === name
}
// One that is known here is the one here, whatever a container says: in the middle of a move both sides have it. And one that the list of
// the machine names for a container, or that was moved to it from here, belongs to that one, whoever else claims it.
function update() {
    const listed = new Map(all().flatMap(container => container.named().map(id => [id, container])))
    const isIts = (id, container) => listed.has(id) ? listed.get(id) === container : canHave(container, id)
    for (const container of all()) container.trim()
    for (const [id, owner] of owners) if (owner.isOver || !owner.sessions.has(id) || !isIts(id, owner)) owners.delete(id)
    for (const container of all()) for (const id of container.sessions.keys()) if (!owners.has(id) && isIts(id, container)) owners.set(id, container)
    const before = JSON.stringify([...elsewhere])
    elsewhere.clear()
    for (const [id, owner] of owners) elsewhere.set(id, owner.listed().starters[id] ?? null)
    // Whoever is above or below one of them here.
    if (JSON.stringify([...elsewhere]) !== before) publishAll()
    for (const id of new Set([...shown.keys(), ...owners.keys()])) show(id)
    noteUnlisted()
    lookers.forEach(looker => looker())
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
    const owner = known(id) ? null : owners.get(id), session = owner && { ...owner.sessions.get(id), machine: owner.machine.name, frames: owner.frames, ...placeOf(id), ...shownJob(id) && { job: shownJob(id) } }, text = JSON.stringify(session)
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
onChange(({ type }) => ["session", "gone", "job"].includes(type) && updateSoon())
// Not soon: until then the pages would have neither this one nor the one there.
onLocks(update)
