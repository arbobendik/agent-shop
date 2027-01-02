// A session that comes home was in a container, and a container isn't trusted: it can have written anything into the transcript, also that
// all checks are to be skipped. So what decides how the session runs here is noted in moved/ID.own when it leaves. Of the part of the
// transcript that came from there, up to the byte `until`, only the conversation counts.
import { mkdir, rename, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { ASKS } from "./modes.js"
import { readIfThere } from "./processes.js"
import { parse } from "./tail.js"

const fileOf = id => join(SHOP_HOME, "moved", `${id}.own`)
const read = async id => {
    const text = await readIfThere(fileOf(id))
    return text === null ? null : parse(text)
}
async function write(id, noted) {
    await mkdir(dirname(fileOf(id)), { recursive: true, mode: 0o700 })
    await writeFile(`${fileOf(id)}.new`, JSON.stringify(noted), { mode: 0o600 })
    await rename(`${fileOf(id)}.new`, fileOf(id))
}

// One session has one transcript, and comes home to the place where it lay when it left. For one that began there this is the one that
// Claude Code gives to its folder. project: a name in ~/.claude/projects.
export const projectOf = async (id, folder) => (await read(id))?.project ?? folder.replace(/[^a-zA-Z0-9]/g, "-")

// {until, at, project, folder, mode, model, effort, entrypoint, fromEditor, ownPrompt}, or null for a session that was never away.
export async function notedOf(id) {
    const noted = await read(id)
    return noted?.until ? noted : null
}
// own: {mode, model, effort} as it would be woken now. One that comes back after all keeps what was known of an earlier journey.
export async function noteLeaving(id, { mode, model, effort }, { file, folder, entrypoint, fromEditor, ownPrompt }) {
    await write(id, { until: (await read(id))?.until ?? null, at: Date.now(), project: basename(dirname(file)), folder, mode, model, effort, entrypoint, fromEditor, ownPrompt })
}
// One that began there was never noted here: it asks for everything.
export async function noteArrival(id, file, folder) {
    const noted = await read(id) ?? { project: basename(dirname(file)), folder, mode: ASKS, model: null, effort: null, entrypoint: null, fromEditor: false, ownPrompt: false }
    await write(id, { ...noted, at: Date.now(), until: (await stat(file)).size })
}
