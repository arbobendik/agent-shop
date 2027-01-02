// What he started by a click at sessions of another machine. Their own agent-shop does the work, but only this service knows who stands above
// whom over all machines: so it puts a new session in its place and tells a manager who isn't in the same container. It trusts no words
// from there: it looks whether the session is gone and the new one there. clicks.json keeps what isn't over yet, also over a restart.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { containerAt, needed, onLook, ownerOf } from "./containers.js"
import { replaceManager, setParent } from "./hierarchy.js"
import { agreedHere, deleteHere } from "./here-too.js"
import { handLockOn } from "./moved.js"
import { wordsOf } from "./news.js"
import { managerAs, notify } from "./notices.js"
import { attempt } from "./queue.js"
import { managerOf, tell } from "./sessions.js"
import { parse } from "./tail.js"
import { alsoStays, notice } from "./wipe.js"

const FILE = join(SHOP_HOME, "clicks.json")
const ONE = /^\/api\/sessions\/([0-9a-f-]{36})\/(wipe|copy|swap)$/
const SEVERAL = "/api/batches"
const KINDS = ["wipe", "copy", "swap"]
const PATIENCE = 60_000 // until a job is seen, or what it did
const LOOK_AGAIN = 5000
// {click, kind, session, name, folder, machine, container, manager and knownThere: who that is here, and there, job: its id, isSeen: whether the
// container has shown that, newSession, here: what lies here and goes with it, see here-too.js, ended: how it ended, overAt, isDone}
let clicks = []

function keep(now) {
    clicks = now
    needed.clear()
    for (const { session, newSession } of clicks) for (const id of [session, newSession]) if (id) needed.add(id)
}

let last = Promise.resolve()
const save = () => (last = last.then(async () => {
    await writeFile(`${FILE}.new`, JSON.stringify(clicks), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
}))

// Before the request goes on. Answers a function that takes what was answered to it, or null when it was refused.
export async function noteClick(container, path, body, at = Date.now()) {
    const [, id, kind] = path.match(ONE) ?? [], isSeveral = path === SEVERAL && KINDS.includes(body?.kind)
    const made = (id ? [id] : isSeveral ? body.sessions.map(({ id }) => id) : []).flatMap(session => {
        const { name, folder } = container.sessions.get(session) ?? {}
        return name === undefined ? [] : [{ click: at, kind: kind ?? body.kind, session, name, folder, machine: container.machine.name, container: container.name }]
    })
    if (!made.length) return () => {}
    const digestOf = session => id ? body?.digest : body.sessions.find(({ id }) => id === session).digest
    for (const one of made) if (one.kind !== "copy") one.here = await agreedHere(one.session, digestOf(one.session), one.kind)
    keep([...clicks.filter(({ session }) => !made.some(one => one.session === session)), ...made])
    made.forEach(one => stateOf(one, at))
    await save()
    return answer => {
        if (!answer) keep(clicks.filter(one => !made.includes(one)))
        else if (id) made[0].job = answer.job
        return save()
    }
}

// "busy", "asks", "done", "off" or "unknown", as the container shows it now; null while it can't be said.
function stateOf(one, now) {
    const container = containerAt(one.machine, one.container), its = container?.sessions.get(one.session), job = its?.job
    if (container === undefined) return null
    // It can have got another one since the click, for example by a swap of that.
    if (its && ownerOf(one.session) === container) Object.assign(one, { manager: managerAs(managerOf(one.session)), knownThere: its.manager })
    if (job?.kind === one.kind) {
        Object.assign(one, { isSeen: true, job: job.id, newSession: job.newSession ?? one.newSession })
        return job.step === "failed" ? "off" : job.needs ? "asks" : "busy"
    }
    const isGone = !container?.everyone.has(one.session), hasNew = Boolean(container && one.newSession) && ownerOf(one.newSession) === container
    if (one.kind === "wipe" ? isGone : hasNew && (one.kind === "copy" || isGone)) return "done"
    if (one.ended && one.ended !== "done") return "off"
    if (one.isSeen || one.ended) one.overAt ??= now
    return now - (one.overAt ?? one.click) > PATIENCE ? "unknown" : "busy"
}
// Its job can have ended while the connection was cut. Only its own agent-shop knows then how, and which session is the new one.
async function askEnd(one) {
    const container = containerAt(one.machine, one.container)
    if (!container || one.ended || container.sessions.get(one.session)?.job) return
    const { ended } = await container.askJson("GET", `/api/sessions/${one.session}/ended`).then(({ answer }) => answer, () => ({}))
    // Without its id it could be an earlier one.
    if (!one.job || ended?.id !== one.job) return
    Object.assign(one, { ended: String(ended.state), newSession: one.newSession ?? (typeof ended.newSession === "string" ? ended.newSession : null) })
}
// On the page, as the end of a job.
function tellEnd({ click, kind, session, name }, text) {
    console.error(text)
    tell({ type: "job", job: { id: `${click} ${session}`, kind, batch: null, session, name, step: "done", text, since: Date.now(), needs: null, error: null } })
}
const tellUnknown = one => {
    const { kind, name, machine } = one
    tellEnd(one, `Nobody can say what became of the ${kind} of ${name} on ${machine}: its end wasn't heard. ${kind === "wipe" ? "" : "If there is a new session, choose its manager yourself. "}Nobody was told.`)
}

async function place(one) {
    const { kind, session, newSession, manager, machine, container, name } = one
    if (kind !== "wipe" && manager) await setParent(newSession, manager.id)
    if (kind === "swap") await replaceManager(session, newSession)
    if (kind !== "copy") await setParent(session, undefined)
    // Only when its own agent-shop shows that it is gone. With a container that isn't there any more nobody knows whether it was deleted.
    if (kind !== "copy" && containerAt(machine, container)) {
        if (kind === "swap") await attempt(`The lock of ${session}`, () => handLockOn(session, newSession))
        const trouble = await deleteHere(one).then(alsoStays, ({ message }) => ` ${message}`)
        if (trouble) tellEnd(one, `${name} is gone on ${machine}, but not all that lay here of it.${trouble}`)
    }
}
// One in the same container was told by its own agent-shop, if that knows it as the manager.
const isToldThere = ({ manager, container, machine, knownThere }) => manager.machine === machine && manager.container === container && knownThere === manager.id

let isLooking = false, timer = null
async function look() {
    if (isLooking || !clicks.length) return
    isLooking = true
    clearTimeout(timer)
    const before = JSON.stringify(clicks)
    await Promise.all(clicks.map(askEnd))
    const now = Date.now(), states = new Map(clicks.map(one => [one, one.isDone ? "done" : stateOf(one, now)]))
    for (const one of clicks) if (states.get(one) === "done" && !one.isDone) {
        await place(one)
        one.isDone = true
    }
    // Those of one click are told together, when none of them is at work any more.
    const isOpen = ({ click }) => clicks.some(one => one.click === click && [null, "busy"].includes(states.get(one)))
    const due = clicks.filter(one => states.get(one) === "done" && !isOpen(one)), told = due.filter(one => one.manager && !isToldThere(one))
    for (const one of clicks) if (states.get(one) === "unknown") tellUnknown(one)
    keep(clicks.filter(one => !due.includes(one) && !["off", "unknown"].includes(states.get(one))))
    if (JSON.stringify(clicks) !== before) await save()
    for (const people of Object.values(Object.groupBy(told, ({ click, kind, manager }) => `${click} ${kind} ${manager.id}`))) {
        const text = people[0].kind === "wipe" ? notice(people) : people.map(wordsOf).join("\n")
        console.log(`${people[0].manager.name} ${await notify(people[0].manager, text)}: ${people.map(({ kind, name }) => `${kind} of ${name}`).join(", ")}`)
    }
    isLooking = false
    if (clicks.length) timer = setTimeout(look, LOOK_AGAIN).unref()
}

export async function readClicks() {
    keep(await parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error))))
    onLook(look)
}
