// A container on another machine goes with its last session, when he has deleted that one and the popup had said so. The program that carries
// decides: it removes none while anything in there exists nowhere else. drops.json keeps what isn't decided yet, also over a restart.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { carry } from "./carry.js"
import { SHOP_HOME } from "./config.js"
import { containerAt } from "./containers.js"
import { forgetLeft } from "./left.js"
import { carryOf } from "./machines.js"
import { attempt } from "./queue.js"
import { tell } from "./sessions.js"
import { parse } from "./tail.js"

const FILE = join(SHOP_HOME, "drops.json")
let drops = [] // {click, kind, session, name, folder, machine, container}
let last = Promise.resolve()
const save = () => (last = last.then(async () => {
    await writeFile(`${FILE}.new`, JSON.stringify(drops), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
}))

// On the page, as the end of a job.
export function tellEnd({ click, kind, session, name }, text) {
    console.error(text)
    tell({ type: "job", job: { id: `${click} ${session}`, kind, batch: null, session, name, step: "done", text, since: Date.now(), needs: null, error: null } })
}

// Whether nothing is left in the container of this machine but these sessions, and a program is there that can remove it.
export const isLastIn = (container, ids) => carryOf(container.machine.name) !== null && [...container.everyone].every(id => ids.includes(id))

async function drop(one) {
    const { session, name, folder, machine, container } = one
    const why = await carry(machine, "drop", { session, to: "here", container, folder, paths: [] }).then(() => forgetLeft(machine, container)).then(() => null, ({ message }) => message)
    drops = drops.filter(other => other !== one)
    await save()
    tellEnd(one, why === null ? `${name} is deleted, and its container on ${machine} is gone, too.` : `${name} is deleted, but not its container on ${machine}: ${why}`)
}
// Nobody waits for it: a move can be on its way, and only one is carried at a time.
const begin = one => void attempt(`The container of ${one.name}`, () => drop(one))

// one: a click whose session is gone there, see clicks-there.js. Another one that has come meanwhile keeps the container.
export async function dropWith({ click, kind, session, name, folder, machine, container }) {
    if (containerAt(machine, container)?.everyone.size !== 0 || drops.some(one => one.machine === machine && one.container === container)) return
    const one = { click, kind, session, name, folder, machine, container }
    drops.push(one)
    await save()
    begin(one)
}

// What can't be read costs only these containers, not the start of the service.
export const readDrops = () => attempt("drops.json", async () => {
    drops = await parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error)))
    drops.forEach(begin)
})
