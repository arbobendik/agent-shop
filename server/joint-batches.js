// One click for several sessions, wherever they are: here, in one container of another machine or in several. Each place does its part as
// a batch of its own, and joint-parts.js puts them together, so that the page has one popup and one line. A batch whose sessions are all
// here needs none of this.
import { randomUUID } from "node:crypto"
import { checkedIds, listsOf } from "./batch-lists.js"
import { callOff, close, shownPart, startHere } from "./batches.js"
import { containerNamed, ownerOf } from "./containers.js"
import { end, hear, joints, plain, save, show, UNKNOWN } from "./joint-parts.js"
import { managerAs } from "./notices.js"
import { answerInTime } from "./outcomes.js"
import { askThere } from "./pass-on.js"
import { Refusal, sendJson } from "./requests.js"
import { managerOf, sessionOfId, setBatch } from "./sessions.js"

// Those elsewhere come first: who manages them is mostly here.
function placesOf(ids) {
    const places = [...Map.groupBy(ids, ownerOf)].map(([container, ids]) => ({ container, ids }))
    return places.sort((one, other) => Boolean(other.container) - Boolean(one.container))
}
const isHere = places => places.every(({ container }) => !container)
// Another machine can take its time.
const answer = async (response, places, work) => isHere(places) ? sendJson(response, 200, await work()) : answerInTime(response, work)
const ask = async (container, method, path, body) => {
    const { status, answer } = await askThere(container, method, path, body)
    if (status !== 200) throw new Refusal(status, `${container.machine.name}: ${plain(answer.error ?? status)}`)
    return answer
}

// A container isn't trusted: one list in another form would keep the popup from showing any of them.
const NAMED = { people: ["name"], jobs: ["command"], formerSessions: ["name"], delete: ["path", "kind"], keep: ["path", "reason"] }, LIVES = ["busy", "idle", "waiting", "stopped", "ended"]
const areNamed = (list, words) => Array.isArray(list) && list.every(one => one && words.every(word => typeof one[word] === "string"))
const isList = list => typeof list.digest === "string" && LIVES.includes(list.state) && Object.entries(NAMED).every(([name, words]) => areNamed(list[name], words)) && list.delete.every(({ bytes, withOthers = [] }) => Number.isFinite(bytes) && areNamed(withOthers, ["name"]))
async function listsThere(container, kind, ids) {
    const machine = container.machine.name, { sessions, error } = await ask(container, "POST", "/api/batches/list", { kind, ids }).catch(({ message }) => ({ error: message }))
    const given = new Map((Array.isArray(sessions) ? sessions : []).filter(list => ids.includes(list?.id)).map(list => [list.id, list]))
    // In its order, the one in which they go.
    return [...new Set([...given.keys(), ...ids])].map(id => {
        const list = given.get(id), name = container.sessions.get(id)?.name ?? id.slice(0, 8)
        if (list && !list.error && isList(list)) return { ...list, name, machine, manager: managerAs(managerOf(id)) }
        return { id, name, machine, error: list?.error ? plain(list.error) : list ? "Its list can't be read." : error ?? "It gave no list." }
    })
}
export async function sendLists(request, response, match, { kind, ids }) {
    const places = placesOf(checkedIds(kind, ids))
    await answer(response, places, async () => ({ sessions: (await Promise.all(places.map(({ container, ids }) => container ? listsThere(container, kind, ids) : listsOf(kind, ids)))).flat() }))
}

// Each place begins all of its part or nothing. What one place refuses doesn't keep the others: that is said at its sessions.
async function startJoint(kind, sessions, places) {
    const id = randomUUID(), nameOf = (container, id) => (container ? container.sessions.get(id) : sessionOfId(id))?.name ?? id.slice(0, 8)
    const joint = { id, kind, at: Date.now(), parts: places.map(({ container, ids }) => ({ machine: container?.machine.name ?? null, container: container?.name ?? null, batch: null, isOver: false, told: [], members: ids.map(id => ({ id, name: nameOf(container, id), state: "waits", text: "" })) })) }
    joints.set(id, joint)
    await save()
    const failures = await Promise.all(places.map(async ({ container, ids }, place) => {
        const part = joint.parts[place], its = ids.map(id => sessions.find(session => session.id === id))
        const { batch, error } = await (container ? ask(container, "POST", "/api/batches", { kind, sessions: its }) : startHere(kind, its, { isPart: true }).then(batch => ({ batch }))).catch(error => ({ error }))
        const isOne = container ? container.claims(batch) : batch
        if (isOne) part.batch = batch
        else end(part, error && !error.maybe ? error.message : UNKNOWN)
        const now = isOne && (container ? container.batches.get(batch) : shownPart(batch))
        if (now) hear(part, now)
        return error?.maybe || isOne ? null : error
    }))
    // Nothing was started anywhere.
    if (failures.every(Boolean)) joints.delete(id)
    await save()
    if (failures.every(Boolean)) throw failures[0]
    show(joint)
    return id
}
export async function startBatch(request, response, match, { kind, sessions }) {
    const places = placesOf(checkedIds(kind, Array.isArray(sessions) ? sessions.map(session => session?.id) : null))
    await answer(response, places, async () => ({ batch: await (isHere(places) ? startHere(kind, sessions) : startJoint(kind, sessions, places)) }))
}

const containerOf = ({ machine, container }) => containerNamed(machine, container)
async function stop(part) {
    if (part.machine === null) return callOff(part.batch)
    const container = containerOf(part)
    if (!container) throw new Refusal(502, `${part.machine} can't be reached now.`)
    await ask(container, "POST", `/api/batches/${part.batch}/cancel`, {})
}
export async function callOffBatch(request, response, [, id]) {
    const open = joints.get(id)?.parts.filter(({ isOver, batch }) => !isOver && batch)
    if (!open) await callOff(id)
    const failures = await Promise.all((open ?? []).map(part => stop(part).then(() => null, ({ message }) => message))), failure = failures.find(Boolean)
    if (failure) throw new Refusal(502, `Not all of it was called off. ${failure}`)
    sendJson(response, 200, {})
}

export async function closeBatch(request, response, [, id]) {
    const joint = joints.get(id)
    if (!joint) await close(id)
    else if (!joint.parts.every(({ isOver }) => isOver)) throw new Refusal(409, "This isn't over yet.")
    else {
        joints.delete(id)
        await save()
        setBatch({ id, isGone: true })
        for (const part of joint.parts.filter(({ batch }) => batch)) {
            if (part.machine === null) await close(part.batch).catch(() => {})
            // There it only lies about.
            else if (containerOf(part)) ask(containerOf(part), "DELETE", `/api/batches/${part.batch}`).catch(() => {})
        }
    }
    sendJson(response, 200, {})
}
