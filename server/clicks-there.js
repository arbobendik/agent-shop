// What he started by a click at sessions of another machine. Their own agent-shop does the work, but only this service knows who stands above
// whom over all machines: so it puts a new session in its place and tells a manager who isn't in the same container. It trusts no words
// from there: it looks whether the session is gone and the new one there. clicks.json keeps what isn't over yet, also over a restart.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { containerAt, onLook, ownerOf } from "./containers.js"
import { replaceManager, setParent } from "./hierarchy.js"
import { wordsOf } from "./news.js"
import { managerAs, notify } from "./notices.js"
import { managerOf } from "./sessions.js"
import { parse } from "./tail.js"
import { notice } from "./wipe.js"

const FILE = join(SHOP_HOME, "clicks.json")
const ONE = /^\/api\/sessions\/([0-9a-f-]{36})\/(wipe|copy|swap)$/
const SEVERAL = "/api/batches"
const KINDS = ["wipe", "copy", "swap"]
const PATIENCE = 60_000 // until a job is seen, or what it did
const LOOK_AGAIN = 5000
// {click, kind, session, name, folder, machine, container, manager and knownThere: who that is here, and there, isSeen: its job, newSession,
// overAt, isDone}
let clicks = []

let last = Promise.resolve()
const save = () => (last = last.then(async () => {
    await writeFile(`${FILE}.new`, JSON.stringify(clicks), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
}))

// Before the request goes on. Answers a function for when it was refused.
export async function noteClick(container, path, body, at = Date.now()) {
    const [, id, kind] = path.match(ONE) ?? [], isSeveral = path === SEVERAL && KINDS.includes(body?.kind)
    const made = (id ? [id] : isSeveral ? body.sessions.map(({ id }) => id) : []).flatMap(session => {
        const { name, folder } = container.sessions.get(session) ?? {}
        return name === undefined ? [] : [{ click: at, kind: kind ?? body.kind, session, name, folder, machine: container.machine.name, container: container.name }]
    })
    if (!made.length) return () => {}
    clicks = [...clicks.filter(({ session }) => !made.some(one => one.session === session)), ...made]
    made.forEach(one => stateOf(one, at))
    await save()
    return () => {
        clicks = clicks.filter(one => !made.includes(one))
        return save()
    }
}

// "busy", "asks", "done" or "off", as the container shows it now; null while it can't be said.
function stateOf(one, now) {
    const container = containerAt(one.machine, one.container), its = container?.sessions.get(one.session), job = its?.job
    if (container === undefined) return null
    // It can have got another one since the click, for example by a swap of that.
    if (its && ownerOf(one.session) === container) Object.assign(one, { manager: managerAs(managerOf(one.session)), knownThere: its.manager })
    if (job?.kind === one.kind) {
        Object.assign(one, { isSeen: true, newSession: job.newSession ?? one.newSession })
        return job.step === "failed" ? "off" : job.needs ? "asks" : "busy"
    }
    const isGone = !its, hasNew = Boolean(container && one.newSession) && ownerOf(one.newSession) === container
    if (one.kind === "wipe" ? isGone : hasNew && (one.kind === "copy" || isGone)) return "done"
    if (one.isSeen) one.overAt ??= now
    return now - (one.overAt ?? one.click) > PATIENCE ? "off" : "busy"
}

async function place({ kind, session, newSession, manager }) {
    if (kind !== "wipe" && manager) await setParent(newSession, manager.id)
    if (kind === "swap") await replaceManager(session, newSession)
    if (kind !== "copy") await setParent(session, undefined)
}
// One in the same container was told by its own agent-shop, if that knows it as the manager.
const isToldThere = ({ manager, container, machine, knownThere }) => manager.machine === machine && manager.container === container && knownThere === manager.id

let isLooking = false, timer = null
async function look() {
    if (isLooking || !clicks.length) return
    isLooking = true
    clearTimeout(timer)
    const before = JSON.stringify(clicks), now = Date.now(), states = new Map(clicks.map(one => [one, one.isDone ? "done" : stateOf(one, now)]))
    for (const one of clicks) if (states.get(one) === "done" && !one.isDone) {
        await place(one)
        one.isDone = true
    }
    // Those of one click are told together, when none of them is at work any more.
    const isOpen = ({ click }) => clicks.some(one => one.click === click && [null, "busy"].includes(states.get(one)))
    const due = clicks.filter(one => states.get(one) === "done" && !isOpen(one)), told = due.filter(one => one.manager && !isToldThere(one))
    clicks = clicks.filter(one => !due.includes(one) && states.get(one) !== "off")
    if (JSON.stringify(clicks) !== before) await save()
    for (const people of Object.values(Object.groupBy(told, ({ click, kind, manager }) => `${click} ${kind} ${manager.id}`))) {
        const text = people[0].kind === "wipe" ? notice(people) : people.map(wordsOf).join("\n")
        console.log(`${people[0].manager.name} ${await notify(people[0].manager, text)}: ${people.map(({ kind, name }) => `${kind} of ${name}`).join(", ")}`)
    }
    isLooking = false
    if (clicks.length) timer = setTimeout(look, LOOK_AGAIN).unref()
}

export async function readClicks() {
    clicks = await parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error)))
    onLook(look)
}
