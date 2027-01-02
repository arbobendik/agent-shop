// The button that moves a session to another machine or back: the list for the popup, and the click.
import { checkedIds } from "./batch-lists.js"
import { beginBatch } from "./batches.js"
import { carry } from "./carry.js"
import { ownerOf } from "./containers.js"
import { lastJobOf, newJob } from "./jobs.js"
import { statesOfMachines } from "./machines.js"
import { askSide, Away, loadOf } from "./move-sides.js"
import "./move.js"
import { answerInTime } from "./outcomes.js"
import { Refusal, sendJson } from "./requests.js"
import { lockOf, sessionOfId } from "./sessions.js"

// What a job needs to know of it; to: the name of the other machine, or null for here.
export function sourceFor(id, to) {
    const owner = ownerOf(id), here = owner ? null : sessionOfId(id), session = here ?? owner?.sessions.get(id)
    if (!session) throw new Refusal(404, "This session isn't known.")
    if (to === null && !owner) throw new Refusal(409, "This session is here already.")
    if (here && lockOf(id)?.state === "away") throw new Refusal(409, lockOf(id).text)
    if (to !== null && owner) throw new Refusal(409, `This session is on ${owner.machine.name}. Move it here first.`)
    const machine = to ?? owner.machine.name
    if (!statesOfMachines().some(({ name, isThere }) => name === machine && isThere)) throw new Refusal(502, `${machine} can't be reached now.`)
    if (session.job && session.job.step !== "failed") throw new Refusal(409, `A ${session.job.kind} of this session is running already.`)
    return { session: id, name: session.name, machine, container: owner?.name ?? null, to }
}

// {id, name, machine, to, folder, state, jobs: the processes that end with it, others: the sessions
// below it that go on, {id, name, sharesFolder}, keep and stays, outside its folder: [{path, reason}], bytes, free, seconds,
// refusals: sentences; with one it can't be moved}.
async function moveList(id, to) {
    const about = sourceFor(id, to)
    const list = await askSide(about, "source", "list").catch(error => Promise.reject(error instanceof Away ? new Refusal(502, error.message) : error))
    const { bytes, free, seconds, refusals = [], stays = [] } = await loadOf(about, list).then(load => carry(about.machine, "check", load)).catch(({ message }) => ({ refusals: [message] }))
    return { id, name: about.name, machine: about.machine, to, folder: list.folder, state: list.state, jobs: list.jobs, others: list.others, keep: list.keep.filter(({ path }) => !path.startsWith(`${list.folder}/`)), bytes, free, seconds, refusals, stays }
}
const targetIn = url => new URL(url, "http://127.0.0.1").searchParams.get("to") || null
export const sendMoveList = (request, response, [, id]) => answerInTime(response, () => moveList(id, targetIn(request.url)))

// seen: the commands of the processes that he saw. goesOn: whether it gets a message that it goes on, see move-steps.js.
export const moveJob = (id, to, { seen = [], goesOn = false }) => {
    if (!Array.isArray(seen) || !seen.every(command => typeof command === "string")) throw new Refusal(400, "The processes must be a list of words.")
    // One that broke off when the other side had it already goes on there, and never begins anew. What he hasn't answered is asked again.
    const { kind, step, handedOver, error, id: _, ...before } = lastJobOf(id) ?? {}
    if (kind === "move" && handedOver) return { ...before, step: "arriving", handedOver }
    return { ...sourceFor(id, to), seen, goesOn: goesOn === true, step: "queued", batchAt: Date.now() }
}
const mustBeTarget = to => {
    if (to !== null && typeof to !== "string") throw new Refusal(400, "The target must be the name of a machine, or null for here.")
}
export async function startMove(request, response, [, id], { to = null, ...more }) {
    mustBeTarget(to)
    const job = await newJob("move", moveJob(id, to, more))
    sendJson(response, 200, { job: job.id })
}

// Several with one click, {to, sessions: [{id, seen, goesOn}]}: one after the other, in this order. Each can be on any machine.
export async function startMoves(request, response, match, { to = null, sessions }) {
    mustBeTarget(to)
    checkedIds("move", Array.isArray(sessions) ? sessions.map(session => session?.id) : null, ["move"])
    const ones = await Promise.all(sessions.map(async ({ id, ...more }) => Promise.resolve().then(() => moveJob(id, to, more)).catch(({ status, message }) => Promise.reject(new Refusal(status ?? 500, `Nothing was started: ${id} can't be moved. ${message}`)))))
    sendJson(response, 200, { batch: await beginBatch("move", ones, { to }) })
}
