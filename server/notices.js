// Tells a manager what became of its people, on whichever machine it runs. One on a machine that is away hears of it when that is back:
// what is owed stands in notices.json, so it is told once, also over a restart.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { findThere, onLook, sessionsThere } from "./containers.js"
import { deliver } from "./messages.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, known, onChange, sessionOfId } from "./sessions.js"
import { parse } from "./tail.js"

const FILE = join(SHOP_HOME, "notices.json")
const LONGEST = 20_000
const PATIENCE = 300_000 // a session there may have to be woken for it
const wanted = () => allowed.buttons
let owed = [] // {manager, text, isSending}

// A session that is somebody's manager, for a job's record: {id, name}, with {machine, container} of one on another machine. null: none.
export function managerAs(id) {
    const { name } = sessionOfId(id) ?? {}, there = name === undefined && sessionsThere().find(session => session.id === id)
    return name !== undefined ? { id, name } : there ? { id, name: there.name, machine: there.machine, container: findThere(there)?.name } : null
}

// Written beside and renamed, one change after the other.
let last = Promise.resolve()
const save = () => (last = last.then(async () => {
    await writeFile(`${FILE}.new`, JSON.stringify(owed), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
}))

const how = ({ delivered }) => delivered ? "is told" : "will read it after the running step"
// Answers what became of it, as the end of a sentence that begins with the manager's name.
export async function notify(manager, text) {
    if (!allowed.buttons) return owe(manager, text, '"buttons" is switched on again')
    if (!manager.machine || known(manager.id)) return deliver(manager.id, text, { wanted }).then(how, error => `isn't told: ${error.message}`)
    const container = findThere(manager)
    if (container === null) return "isn't told: it isn't there any more"
    const { status, answer, error } = container ? await container.askJson("POST", `/api/sessions/${manager.id}/notice`, { text }, PATIENCE).then(said => said, error => ({ error })) : {}
    if (status) return status === 200 ? how(answer) : `isn't told: ${answer.error}`
    if (error?.maybe) return "may not have heard of it"
    return owe(manager, text, `${manager.machine} can be reached again`)
}
async function owe(manager, text, when) {
    owed.push({ manager, text })
    await save()
    return `is told when ${when}`
}

// One after the other, and each stays in the file until it has been told: the service can end at any moment, and waking a manager takes long.
let isGiving = false
async function giveOwed() {
    if (isGiving) return
    isGiving = true
    const next = () => allowed.buttons ? owed.find(({ manager }) => known(manager.id) || findThere(manager) !== undefined) : null
    for (let one = next(); one; one = next()) {
        one.isSending = true
        await save()
        const how = await notify(one.manager, one.text)
        console.log(`${one.manager.name} ${how}: ${one.text.slice(0, 200)}`)
        owed = owed.filter(other => other !== one)
        await save()
    }
    isGiving = false
}

export async function readNotices() {
    owed = await parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error)))
    // Cut off by the end of the service before this one: sent again it could be told twice.
    for (const { manager, text } of owed.filter(({ isSending }) => isSending)) console.error(`${manager.name} may not have heard of it: ${text.slice(0, 200)}`)
    owed = owed.filter(({ isSending }) => !isSending)
    onLook(giveOwed)
    onChange(({ type }) => type === "sessions" && giveOwed())
}

// Asked by the agent-shop of another machine for a manager that runs here.
export async function sendNotice(request, response, [, id], { text }) {
    if (typeof text !== "string" || !text.trim() || text.length > LONGEST) throw new Refusal(400, `A notice must have words, at most ${LONGEST} characters.`)
    sendJson(response, 200, await deliver(id, text, { wanted }))
}
