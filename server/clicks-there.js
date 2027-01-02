// What he started by a click at sessions of another machine. Their own agent-shop does the work, but only this service knows who stands above
// whom over all machines: so it puts a new session in its place and tells a manager who isn't in the same container. It trusts no words
// from there: it looks whether the session is gone and the new one there. clicks.json keeps what isn't over yet, also over a restart.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { parse } from "./tail.js"

const FILE = join(SHOP_HOME, "clicks.json")
const ONE = /^\/api\/sessions\/([0-9a-f-]{36})\/(wipe|copy|swap)$/
const SEVERAL = "/api/batches"
const KINDS = ["wipe", "copy", "swap"]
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
    await save()
    return () => {
        clicks = clicks.filter(one => !made.includes(one))
        return save()
    }
}

export async function readClicks() {
    clicks = await parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error)))
}
