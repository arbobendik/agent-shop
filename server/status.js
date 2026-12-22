// What a session says of itself for its box: AGENT_SHOP_HOME/backgrounds/SESSION-ID.json, {eta, text, bad, picture}, each optional.
import { open } from "node:fs/promises"
import { join } from "node:path"
import { BACKGROUNDS } from "./backgrounds.js"
import { READ_ONLY, typeOf } from "./file-kind.js"
import { oneLine, PICTURES } from "./seen.js"
import { ShownFile } from "./shown-files.js"
import { parse } from "./tail.js"

const LARGEST_STATUS = 64 << 10
const LARGEST_PICTURE = 32 << 20
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/
const MOMENT = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/
// A time of the day that lies no longer than this before the writing has passed; an earlier one is tomorrow's.
const PASSED_MS = 2 * 3600e3

// The moment meant by "23:45" or "2026-12-22T23:45+01:00" in a file written at `written`; undefined when it is neither.
export function momentOf(eta, written) {
    if (typeof eta !== "string") return undefined
    if (MOMENT.test(eta)) return Date.parse(eta) || undefined
    const [, hours, minutes] = eta.match(CLOCK) ?? []
    if (!hours) return undefined
    const moment = new Date(written - PASSED_MS)
    moment.setHours(hours, minutes, 0, 0)
    if (moment < written - PASSED_MS) moment.setDate(moment.getDate() + 1)
    return moment.getTime()
}

const isGiven = value => value !== undefined && value !== null
// The status in a file's text, with `problem`, a sentence for whoever wrote it, when a part of it can't be used.
export function readStatus(said, written) {
    if (said === null || typeof said !== "object" || Array.isArray(said)) return { problem: "Its status file isn't a JSON object." }
    const eta = isGiven(said.eta) ? momentOf(said.eta, written) : null
    const isPath = typeof said.picture === "string" && /^(?:~?\/)[^\0]+$/.test(said.picture)
    const problems = [
        eta === undefined && `The eta in its status file must look like "23:45" or "2026-12-22T23:45+01:00".`,
        isGiven(said.text) && typeof said.text !== "string" && "The text in its status file isn't a text.",
        isGiven(said.bad) && typeof said.bad !== "boolean" && `"bad" in its status file must be true or false.`,
        isGiven(said.picture) && !isPath && "The picture in its status file must be a whole path.",
        isPath && !PICTURES.includes(typeOf(said.picture)) && "The picture in its status file must be a png, jpg, gif, webp or avif.",
    ]
    const problem = problems.find(Boolean) || null
    return {
        eta: eta ?? null, text: typeof said.text === "string" ? oneLine(said.text) : null, bad: said.bad === true, problem,
        path: isPath && PICTURES.includes(typeOf(said.picture)) ? said.picture : null,
    }
}

// null when there is no such file. An agent can put anything there, as with a background.
async function readFileOf(id) {
    const handle = await open(join(BACKGROUNDS, `${id}.json`), READ_ONLY).then(handle => handle, error => error.code === "ENOENT" ? null : error)
    if (!handle) return null
    if (handle instanceof Error) return { problem: `Its status file can't be read (${handle.code}).` }
    const stat = await handle.stat(), fits = stat.isFile() && stat.size <= LARGEST_STATUS
    const text = fits ? await handle.readFile("utf8").then(text => text, () => null) : null
    await handle.close()
    if (text === null) return { problem: "Its status file isn't a file of at most 64 KB." }
    return parse(text).then(said => readStatus(said, stat.mtimeMs), () => ({ problem: "Its status file isn't valid JSON." }))
}

const pictures = new Map() // id: the ShownFile of the picture named in its status

// {address, at} or {problem} of the picture, null as long as nothing is known of it. It is followed on the disk, so that one
// written anew under the same name is shown, too: onPicture gets each new state.
function follow(id, path, onPicture) {
    const before = pictures.get(id)
    if (before?.path === path) return before.found
    before?.close()
    pictures.delete(id)
    if (!path) return null
    const file = new ShownFile(path, ({ error, size, version, isTorn, changed }) => {
        // Half a file is one being written; the one before stays until it is whole.
        if (pictures.get(id) !== file || isTorn && file.found) return
        const problem = error ?? (size > LARGEST_PICTURE ? `it is larger than ${LARGEST_PICTURE >> 20} MB.` : isTorn ? "its end is missing." : null)
        file.found = problem ? { problem: `The picture in its status file isn't shown: ${problem}` } : { address: `/file/${file.id}?${version}`, at: changed }
        onPicture(file.found)
    })
    pictures.set(id, file)
    return null
}

// The session's status as it stands on the disk now, or null.
export async function statusOf(id, onPicture) {
    const status = await readFileOf(id), picture = follow(id, status?.path ?? null, onPicture) ?? null
    return status && { ...status, picture }
}
