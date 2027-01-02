// What he started with one click at sessions of several places, see joint-batches.js: its parts as each place tells of them, put together
// for the page. It lies in joint.json until he has read the outcome.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isBatch, onPart, outcome } from "./batches.js"
import { SHOP_HOME } from "./config.js"
import { containerAt, onBatchThere, onLook } from "./containers.js"
import { statesOfMachines } from "./machines.js"
import { attempt } from "./queue.js"
import { setBatch } from "./sessions.js"
import { parse } from "./tail.js"

const FILE = join(SHOP_HOME, "joint.json")
const FINAL = ["done", "off", "failed"]
const STATES = [...FINAL, "waits", "works", "asks"]
const LONGEST_SAID = 500
const SHOWN_EVERY = 200
export const UNKNOWN = "Nobody can say what became of it. Look at its box."

// id: {id, kind, at, parts}; a part is {machine, container: both null for here, members: [{id, name, state, text}] as heard last, batch: its
// id there, or null while nobody has answered, told: sentences on who heard, isOver}.
export const joints = new Map()
export const isJoint = id => joints.has(id)

let last = Promise.resolve(), saved = "[]"
export function save() {
    const result = last.then(async () => {
        const text = JSON.stringify([...joints.values()])
        if (text === saved) return
        await writeFile(`${FILE}.new`, text, { mode: 0o600 })
        await rename(`${FILE}.new`, FILE)
        saved = text
    })
    last = result.catch(() => {})
    return result
}

// A container isn't trusted: only words in the right places come from it.
export const plain = text => String(text ?? "").replace(/\p{Cc}/gu, " ").slice(0, LONGEST_SAID)
export function hear(part, batch) {
    for (const member of part.members) {
        const { state, text } = batch.members?.find?.(other => other?.id === member.id) ?? {}
        if (STATES.includes(state)) Object.assign(member, { state, text: plain(text) })
    }
    Object.assign(part, { isOver: batch.isOver === true, told: Array.isArray(batch.told) ? batch.told.slice(0, part.members.length).map(plain) : [] })
    if (part.isOver) end(part, UNKNOWN)
}
// Whatever has no end yet has this one.
export function end(part, text) {
    for (const member of part.members) if (!FINAL.includes(member.state)) Object.assign(member, { state: "failed", text })
    part.isOver = true
}
export function show({ id, kind, at, parts }) {
    const members = parts.flatMap(({ members }) => members), isOver = parts.every(({ isOver }) => isOver)
    setBatch({ id, kind, at, isOver, text: isOver ? outcome({ kind, members, told: parts.flatMap(({ told }) => told) }) : null, members })
}
// A container can say something new all the time; the page hears of it a few times a second.
const due = new Set()
function showSoon(joint) {
    if (!due.size) setTimeout(() => {
        const now = [...due].filter(({ id }) => joints.has(id))
        due.clear()
        now.forEach(show)
        attempt("What became of a click for several", save)
    }, SHOWN_EVERY)
    due.add(joint)
}
const partsOf = (batch, machine, container) => [...joints.values()].flatMap(joint => joint.parts.filter(part => part.batch === batch && part.machine === machine && part.container === container).map(part => ({ joint, part })))
function heard(batch, machine, container) {
    for (const { joint, part } of partsOf(batch.id, machine, container)) {
        if (!batch.isGone) hear(part, batch)
        else if (!part.isOver) end(part, UNKNOWN)
        showSoon(joint)
    }
}
onPart(batch => heard(batch, null, null))
onBatchThere((batch, { machine, name }) => heard(batch, machine.name, name))
// Its container is gone, or its machine isn't in the settings any more.
onLook(() => {
    for (const joint of joints.values()) for (const part of joint.parts) if (!part.isOver && part.machine !== null && (containerAt(part.machine, part.container) === null || !statesOfMachines().some(({ name }) => name === part.machine))) {
        end(part, UNKNOWN)
        showSoon(joint)
    }
})

// Before the batches of this machine go on after a start of the service.
export async function readJoint() {
    saved = await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error))
    for (const joint of await parse(saved)) {
        joints.set(joint.id, joint)
        // Its answer was never heard, or the click here never came through.
        for (const part of joint.parts) if (!part.isOver && (!part.batch || part.machine === null && !isBatch(part.batch))) end(part, UNKNOWN)
        show(joint)
    }
    await save()
}
