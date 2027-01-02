// The two sides of a move: this machine and a container of another one. to: the name of the other machine, or null for a move to here.
// A container isn't trusted: where its files may come to is decided by what is known here.
import { join } from "node:path"
import { BACKGROUNDS } from "./backgrounds.js"
import { CLAUDE_HOME, COMMIT } from "./config.js"
import { containerAt } from "./containers.js"
import { STEPS } from "./move-steps.js"
import { sentWith } from "./left.js"
import { mustBeFree } from "./others.js"
import { projectOf } from "./noted.js"
import { Refusal } from "./requests.js"
import { sessionOfId } from "./sessions.js"
import { isOwnPlace, TEMPORARY } from "./wipe-list.js"

// Not what would be run or sent here as his own: scripts that are read before every command, his kept message, a choice of the mode.
const PROJECTS = join(CLAUDE_HOME, "projects")
const MAY_COME = [PROJECTS, join(CLAUDE_HOME, "file-history"), TEMPORARY, BACKGROUNDS]
const comesHome = (path, id, transcript) => isOwnPlace(path, id) && MAY_COME.some(place => path.startsWith(`${place}/`)) && (path === transcript || !path.endsWith(`/${id}.jsonl`))

const PATIENCE = 300_000 // a session may have to be woken
// The other machine can't be asked now. Nobody knows whether the last request did something; each can be repeated.
export class Away extends Error {}
// The machine is there, but the container isn't in its list. A new one can still come.
export class Gone extends Away {}
function doubtThere({ machine, container: name }) {
    const container = containerAt(machine, name)
    return container ? null : container === null ? new Gone(`${name ?? "Its container"} isn't on ${machine} any more.`) : new Away(`${machine} can't be reached now.`)
}

// What a container says has to have the form that is asked for below.
const isText = text => typeof text === "string", areTexts = all => Array.isArray(all) && all.every(isText)
const NAMED = { jobs: ["command"], others: ["id"], paths: ["path", "kind"], keep: ["path", "reason"] }
const isList = answer => isText(answer.folder) && Number.isFinite(answer.lastActivity) && Object.entries(NAMED).every(([name, texts]) => Array.isArray(answer[name]) && answer[name].every(one => one && texts.every(text => isText(one[text]))))
    && areTexts(answer.unseen ?? []) && (!answer.moved || areTexts(answer.moved.ended))

const isHere = ({ to }, side) => (side === "source") === (to !== null)

async function askThere({ session, machine, container: name }, step, body) {
    const doubt = doubtThere({ machine, container: name }), container = containerAt(machine, name)
    if (doubt) throw doubt
    const isRead = step === "list", path = `/api/sessions/${session}/${isRead ? "leave" : step}`
    const { status, answer } = await container.askJson(isRead ? "GET" : "POST", path, body, PATIENCE).then(said => said, error => Promise.reject(error.status === 502 ? new Away(error.message) : error))
    if (status === 502) throw new Away(`${machine} can't be reached now.`)
    if (status !== 200) throw new Error(`${machine}: ${String(answer.error ?? status).replace(/\p{Cc}/gu, " ").slice(0, 500)}`)
    return answer
}
// Two versions can differ in what they say and do in a move. An old one names no commit at all.
export const mustBeSame = (machine, { commit }) => {
    if (commit !== COMMIT) throw new Refusal(409, `agent-shop on ${machine} is another version than here, so no session can be moved.`)
}
// side: "source" or "target"; step: see move-steps.js.
export async function askSide(job, side, step, body = {}) {
    if (isHere(job, side)) return STEPS[step](job.session, body)
    // Before it ends the session, and not only after that.
    if (side === "source" && step === "leave") mustBeSame(job.machine, await askThere(job, "list"))
    const answer = await askThere(job, step, body)
    if (side === "source" && step === "list") mustBeSame(job.machine, answer)
    if (side === "source" && ["list", "leave"].includes(step) && !isList(answer)) throw new Refusal(502, `${job.machine} gave a list that can't be read.`)
    return answer
}
export const canAsk = (job, side) => isHere(job, side) || !doubtThere(job)

// The session as its side shows it now, or null.
export const sessionAt = (job, side) => isHere(job, side) ? sessionOfId(job.session) : containerAt(job.machine, job.container)?.sessions.get(job.session) ?? null

// What `carry` is to take, from the list of the side it leaves.
export async function loadOf(job, { folder, paths }) {
    const { session, to, container } = job, load = { session, to: to === null ? "here" : "there", container, folder, paths: paths.map(({ path, kind }) => ({ path, kind })) }
    if (to !== null) return load
    const sent = await sentWith({ machine: job.machine, container, folder })
    if (!sent) throw new Error(`Its folder ${JSON.stringify(folder)} isn't one that was moved to ${job.machine} from here, so nothing is written there.`)
    await mustBeFree(folder, session)
    const transcript = join(PROJECTS, await projectOf(session, folder), `${session}.jsonl`), coming = load.paths.filter(({ path }) => comesHome(path, session, transcript))
    if (!coming.some(({ path }) => path === transcript)) throw new Error("Its conversation lies at another place there than it would here, so it doesn't come home.")
    return { ...load, sent, paths: coming }
}
