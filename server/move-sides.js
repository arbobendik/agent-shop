// The two sides of a move: this machine and a container of another one. to: the name of the other machine, or null for a move to here.
// A container isn't trusted: where its files may come to is decided by what is known here.
import { join } from "node:path"
import { BACKGROUNDS } from "./backgrounds.js"
import { CLAUDE_HOME } from "./config.js"
import { containerAt } from "./containers.js"
import { STEPS } from "./move-steps.js"
import { knownFolder } from "./moved.js"
import { sessionOfId } from "./sessions.js"
import { isOwnPlace, TEMPORARY } from "./wipe-list.js"

// Not what would be run or sent here as his own: scripts that are read before every command, his kept message, a choice of the mode.
const MAY_COME = [join(CLAUDE_HOME, "projects"), join(CLAUDE_HOME, "file-history"), TEMPORARY, BACKGROUNDS]
const comesHome = (path, id) => typeof path === "string" && isOwnPlace(path, id) && MAY_COME.some(place => path.startsWith(`${place}/`))

const PATIENCE = 300_000 // a session may have to be woken
// The other machine can't be asked now. Nobody knows whether the last request did something; each can be repeated.
export class Away extends Error {}

const isHere = ({ to }, side) => (side === "source") === (to !== null)

async function askThere({ session, machine, container: name }, step, body) {
    const container = containerAt(machine, name)
    if (!container) throw new Away(`${machine} can't be reached now.`)
    const isRead = step === "list", path = `/api/sessions/${session}/${isRead ? "leave" : step}`
    const { status, answer } = await container.askJson(isRead ? "GET" : "POST", path, body, PATIENCE).then(said => said, error => Promise.reject(error.status === 502 ? new Away(error.message) : error))
    if (status === 502) throw new Away(`${machine} can't be reached now.`)
    if (status !== 200) throw new Error(`${machine}: ${String(answer.error ?? status).replace(/\p{Cc}/gu, " ").slice(0, 500)}`)
    return answer
}
// side: "source" or "target"; step: see move-steps.js.
export const askSide = (job, side, step, body = {}) => isHere(job, side) ? STEPS[step](job.session, body) : askThere(job, step, body)

// The session as its side shows it now, or null.
export const sessionAt = (job, side) => isHere(job, side) ? sessionOfId(job.session) : containerAt(job.machine, job.container)?.sessions.get(job.session) ?? null

// What `carry` is to take, from the list of the side it leaves.
export async function loadOf(job, { folder, paths }) {
    const { session, to, container } = job, load = { session, to: to === null ? "here" : "there", container, folder, paths: paths.map(({ path, kind }) => ({ path, kind })) }
    if (to !== null) return load
    if (!await knownFolder(job.machine, container, folder)) throw new Error(`Its folder ${JSON.stringify(folder)} isn't one that was moved to ${job.machine} from here, so nothing is written there.`)
    return { ...load, paths: load.paths.filter(({ path }) => comesHome(path, session)) }
}
