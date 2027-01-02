// Which folders went from here into which container, and with which session: only into such a folder anything is ever written from there.
// That is kept apart from the lock of the session, because others can have begun in the same container, as a copy or in its place, and come
// home when that one is home already or deleted. It counts until the container is gone.
import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { inOrder } from "./queue.js"
import { parse } from "./tail.js"

const FILE = join(SHOP_HOME, "left.json")
const read = async () => parse(await readFile(FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "[]" : Promise.reject(error)))
const change = inOrder(async (_, work) => {
    const before = await read(), now = work(before)
    if (JSON.stringify(now) === JSON.stringify(before)) return
    await writeFile(`${FILE}.new`, JSON.stringify(now), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
})
const isSame = (one, other) => ["machine", "container", "folder"].every(name => one[name] === other[name])

// one: {machine, container, folder, sent: the session}.
export const noteLeft = ({ machine, container, folder, sent }) => change(FILE, all => [...all.filter(one => !isSame(one, { machine, container, folder })), { machine, container, folder, sent }])
// Its container doesn't exist any more. The name isn't given again.
export const forgetLeft = (machine, container) => change(FILE, all => all.filter(one => one.machine !== machine || one.container !== container))

// The session with which exactly this folder went from here into that container, or null. One inside or around it doesn't count: what programs
// here run by themselves is looked for from the folder that is carried.
export const sentWith = async one => (await read()).find(other => isSame(one, other))?.sent ?? null
