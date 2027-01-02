// What a move to another machine does with a session on its own side: it leaves, is away, stays after all, or arrives. Each step can be
// asked for again after an interruption and then ends in the same state. The move itself is a job of the service that the owner uses,
// which asks here directly or, for the other side, by a request.
import { setTimeout as wait } from "node:timers/promises"
import { endSession } from "./gate.js"
import { jobOf } from "./jobs.js"
import { deliver } from "./messages.js"
import { clearMoved, dropAside, forgetOwed, movedAs, oweWords, owedWords, putAside, setMoved } from "./moved.js"
import { argumentsOf, childrenOf, claudeProcesses, parentsOfAll, signal, startOf } from "./processes.js"
import { quoted } from "./quoted.js"
import { readHolders, REGISTRY } from "./registry.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, sessionOfId } from "./sessions.js"
import { endOf, wasGiven } from "./was-given.js"
import { wipeList } from "./wipe-list.js"

const GOES_WITHIN = 5000
const SEEN_WITHIN = 5000
const MOST_NAMED = 20
const AT_WORK = ["busy", "waiting"]

// Every living session but this one, {pid, id, name, folder}: also one that has just been started and isn't in the registry yet, without
// a name. isApart(pid): whether a process belongs to one of them. That is the session, all below it, and what started it, because that
// often passes a signal on. Nothing above `top` counts: a session can itself run below another one.
async function othersThan(id, top = null) {
    const holders = await readHolders(), known = new Set(holders.map(({ pid }) => pid)), starting = (await claudeProcesses()).filter(({ pid }) => !known.has(pid))
    const others = [...holders, ...starting.map(({ pid, session }) => ({ pid, id: session, name: null, folder: null }))].filter(other => other.id !== id), parents = await parentsOfAll()
    const lineOf = pid => {
        const line = []
        for (let at = pid; at > 1 && at !== top; at = parents.get(at)) line.push(at)
        return line
    }
    const pids = new Set(others.map(({ pid }) => pid)), starters = new Set(others.flatMap(({ pid }) => lineOf(pid)))
    return { others, isApart: pid => starters.has(pid) || lineOf(pid).some(at => pids.has(at)) }
}

const isWithin = (one, other) => one === other || one.startsWith(`${other}/`)
// What runs below the process of a session: {jobs: its own, {pid, start, command}, others: the other living sessions there,
// {id, name, sharesFolder: whether it works in the same folder}}. These are never ended with it.
async function below(id, pid, folder) {
    const children = await childrenOf(pid), { others, isApart } = await othersThan(id, pid)
    const jobs = await Promise.all(children.filter(pid => !isApart(pid)).map(async pid => ({ pid, start: await startOf(pid), command: (await argumentsOf(pid)).join(" ").trim().slice(0, 200) })))
    return {
        // What ended while it was looked at is none any more.
        jobs: jobs.filter(({ start, command }) => start && command),
        others: others.filter(({ pid }) => children.includes(pid)).map(other => ({ id: other.id, name: other.name, sharesFolder: Boolean(other.folder) && (isWithin(other.folder, folder) || isWithin(folder, other.folder)) })),
    }
}

// {moved: its lock or null} and, if the session is here, {id, name, folder, state, lastActivity, trouble, process, jobs: what ends with it,
// {pid, command}, others: see below, paths: its own records, keep: what stays}. The same code lists the records for a deletion.
async function list(id) {
    const moved = await movedAs(id), found = await wipeList(id), session = sessionOfId(id)
    if (!moved && !(found && session)) throw new Refusal(404, "This session isn't known.")
    if (!found || !session) return { moved }
    const { name, folder, process, keep } = found, { state, lastActivity, trouble } = session
    const paths = found.delete.filter(({ path, kind }) => kind === "own" && !path.startsWith(`${REGISTRY}/`)).map(({ path, kind, bytes }) => ({ path, kind, bytes }))
    const { jobs, others } = process ? await below(id, process.pid, folder) : { jobs: [], others: [] }
    return { moved, id, name, folder, state, lastActivity, trouble, process, jobs: jobs.map(({ pid, command }) => ({ pid, command })), others, paths, keep: keep.map(({ path, reason }) => ({ path, reason })) }
}

// They would go on writing in the folder while it is copied. Each signal is for what is no other session's in that moment: one of them can
// have become a session or have started one since it was listed.
async function endJobs(id, jobs) {
    const living = async () => (await Promise.all(jobs.map(async job => await startOf(job.pid) === job.start && job))).filter(Boolean)
    const end = async name => {
        const { isApart } = await othersThan(id), own = (await living()).filter(({ pid }) => !isApart(pid))
        for (const { pid } of own) await signal(pid, name)
        return own
    }
    const asked = await end("SIGTERM"), isLeft = async ({ pid, start }) => await startOf(pid) === start
    for (const until = Date.now() + GOES_WITHIN; (await Promise.all(asked.map(isLeft))).includes(true) && Date.now() < until;) await wait(50)
    await end("SIGKILL")
}

// seen: the commands that he saw in the list. Answers the list as it is then, with moved.ended; or, and nothing has happened, {isBusy: "it"},
// or {unseen} with processes that he hasn't seen.
async function leave(id, { machine = null, container = null, seen = [] }) {
    const { moved, ...found } = await list(id), other = jobOf(id)
    if (moved && !["ending", "leaving"].includes(moved.state)) throw new Refusal(409, "This session has left already, or is still arriving.")
    if (other && other.kind !== "move") throw new Refusal(409, `A ${other.kind} of this session is running.`)
    if (moved?.state === "leaving") return { moved, ...found }
    const holder = (await readHolders()).findLast(holder => holder.id === id) ?? null, { jobs } = holder ? await below(id, holder.pid, found.folder) : { jobs: [] }
    if (!moved) {
        const unseen = jobs.map(({ command }) => command).filter(command => !seen.includes(command))
        if (AT_WORK.includes(holder?.state)) return { ...found, isBusy: "it" }
        if (unseen.length) return { ...found, unseen }
    }
    // Written down before the first of them is ended: afterwards nobody could say any more which ones were its own.
    const toEnd = moved?.toEnd ?? jobs.map(({ pid, start }) => ({ pid, start })), what = { machine, container, folder: found.folder, ended: jobs.map(({ command }) => command), ...moved, toEnd }
    // Asked to end, Claude Code ends its background commands first, and another session can run in one. So it isn't asked then: its turn is
    // over, and its conversation is written.
    const how = async () => (await below(id, holder.pid, found.folder)).others.length ? "SIGKILL" : "SIGTERM"
    await endSession(id, holder, { begin: () => setMoved(id, "ending", what), how, take: async () => {
        await endJobs(id, toEnd)
        await setMoved(id, "leaving", { ...what, toEnd: [] })
    } })
    return list(id)
}

// The other side runs it now.
async function away(id, { container }) {
    const moved = await movedAs(id)
    if (!["leaving", "away"].includes(moved?.state)) throw new Refusal(409, "This session isn't leaving.")
    if (moved.state === "leaving") await setMoved(id, "away", { ...moved, container: container ?? moved.container })
    await putAside(id)
    return {}
}

// Only before the other side has it: nobody else runs it then.
async function stay(id) {
    const moved = await movedAs(id)
    if (moved && !["ending", "leaving"].includes(moved.state)) throw new Refusal(409, "This session has left already, or is still arriving.")
    await clearMoved(id)
    return {}
}

const arrivalText = (from, ended) => `From agent-shop, by the owner's click: you have been moved ${from ? `from ${quoted(from)} ` : ""}to another machine, with your folder and your conversation. ${ended.length ? `These processes of yours were ended: ${ended.slice(0, MOST_NAMED).map(quoted).join(", ")}${ended.length > MOST_NAMED ? " and others" : ""}. Start again what you still need.` : "No process of yours was running."} Go on with your work.`

// since: the time of its last entry where it comes from. goesOn: it was in the middle of its work, so it gets one message, which is owed
// until it stands in the conversation. Answers {lastActivity: of its last entry before that message, toldAt: when that was read, or null}.
async function arrive(id, { goesOn = false, from = null, ended = [], since = 0 }) {
    if (from !== null && typeof from !== "string" || !Array.isArray(ended) || !ended.every(command => typeof command === "string")) throw new Refusal(400, "The names of the processes must be a list of words.")
    // A conversation that is still being read isn't taken for an older one.
    for (const end = Date.now() + SEEN_WITHIN; !(sessionOfId(id)?.lastActivity >= since) && Date.now() < end;) await wait(50)
    const moved = await movedAs(id), { lastActivity } = sessionOfId(id) ?? {}
    if (lastActivity === undefined) throw new Refusal(409, "Its conversation isn't here yet.")
    if (lastActivity < since) throw new Refusal(409, "Its conversation ends earlier here than where it comes from.")
    // "away" would be the old copy of one that left from here.
    if (moved && moved.state !== "arriving") throw new Refusal(409, "This session isn't arriving.")
    if (moved) {
        // One from an earlier move isn't said any more.
        await (goesOn === true ? oweWords(id, { text: arrivalText(from, ended), from: await endOf(id), lastActivity }) : forgetOwed(id))
        await dropAside(id)
        await clearMoved(id)
    }
    const owed = await owedWords(id)
    if (!owed) return { lastActivity, toldAt: null }
    const isTold = await wasGiven(id, owed.from, text => text.trim() === owed.text.trim())
    const { at = Date.now() } = isTold ? {} : await deliver(id, owed.text, { wanted: () => allowed.buttons })
    await forgetOwed(id)
    return { lastActivity: owed.lastActivity, toldAt: at }
}

// One step of a session after the other: one that was asked for when the connection broke off can still be at work here when the move asks
// for the next one, and would undo it.
const turns = new Map() // session: when its last step is over
const inOrder = step => (id, body) => {
    const answer = (turns.get(id) ?? Promise.resolve()).then(() => step(id, body)), over = answer.then(() => {}, () => {})
    turns.set(id, over)
    over.then(() => turns.get(id) === over && turns.delete(id))
    return answer
}
export const STEPS = { list, leave: inOrder(leave), away: inOrder(away), stay: inOrder(stay), arrive: inOrder(arrive) }
export const sendLeaveList = async (request, response, [, id]) => sendJson(response, 200, await list(id))
export const takeStep = async (request, response, [, id, step], body) => sendJson(response, 200, await STEPS[step](id, body))
