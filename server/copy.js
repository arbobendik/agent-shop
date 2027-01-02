// Copy and swap: a new session with the goal prompt of an old one, vetted by its manager. A swap then deletes the old one.
import { randomUUID } from "node:crypto"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { isDecision, newDecision, waitForProof } from "./approvals.js"
import * as texts from "./copy-texts.js"
import { firstPrompt } from "./first-prompt.js"
import { isWrapped, startSession } from "./gate.js"
import { readHierarchy, replaceManager, setParent } from "./hierarchy.js"
import { ask, goThrough, mustBeThere, send } from "./job-steps.js"
import { mayBegin } from "./line.js"
import { waitOrAsk } from "./missing.js"
import { folderOf, jobKind, keepsAgent, saveJob, stopIfCalledOff } from "./jobs.js"
import { isTaken, takerOf } from "./neighbours.js"
import { wordsOf } from "./news.js"
import { managerAs, notify } from "./notices.js"
import { Refusal } from "./requests.js"
import { environment, holderOf, sessionOfId, setHierarchy, transcriptOf } from "./sessions.js"
import { replaceStarter } from "./starters.js"
import { waitForFirstAnswer } from "./waiting.js"
import { FOR_SUCCESSOR, FROM_SUCCESSOR, wipeList } from "./wipe-list.js"
import { agreedPaths, alsoStays, notice, seenIn, wipeFor } from "./wipe.js"
import { isOnlyWoken, rememberList, shownList } from "./woken.js"
import { ownOf } from "../panel/own.js"

const PAUSE = 500
const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i

const ANY_FOLDER_LINE = /^folder:/i

const agentOf = job => ({ id: job.session, name: job.name })

async function prepare(job) {
    mustBeThere(job.session, job.name)
    job.files = folderOf(job.id)
    await mkdir(job.files, { recursive: true, mode: 0o700 })
    await writeFile(texts.original(job), await firstPrompt(transcriptOf(job.session).file))
    await saveJob(job, { newSession: job.successor ?? randomUUID() })
}

// In a swap the agent is asked by its manager, so both must be through before the text counts as missing.
const draftOf = job => waitOrAsk(job, {
    who: agentOf(job), role: "agent", what: "text", isIt: name => name === basename(texts.draft(job)), others: job.kind === "swap" && job.manager ? [job.manager] : [],
    write: () => job.kind === "copy" ? texts.askForUpdate(job) : texts.askForInstructions(job), accept: text => readText(job, text),
})
const takeDraft = async job => {
    const { his } = await draftOf(job)
    if (his) await saveJob(job, { ...his, byHim: true })
}

// {text} of the manager's file once its transcript shows it as its own work. When that can't come any more the owner is asked, and
// {his} is his answer; if it comes after all, the question goes away. before(): what is done directly before he is asked.
export async function decided(job, kind, { path }, needs, more, check, before = () => {}) {
    const { name } = job.manager
    await saveJob(job, { text: `The transcript of ${name} is awaited: it must show that ${name} wrote this itself` })
    const shown = await waitForProof(job, kind, path)
    if (shown.text !== undefined) return shown
    await before()
    return ask(job, needs, { ...more, text: `The transcript of ${name} doesn't show that it wrote this itself, so please decide` }, async answer => ({ his: await check(answer) }),
        (job, needs, check) => waitForProof(job, kind, path, { needs, check }))
}

// {newFolder, prompt} of an approved text, or a Refusal, so that he can correct his answer.
async function readText(job, text) {
    if (typeof text !== "string") throw new Refusal(400, "The text is missing.")
    const [line, folder = job.folder] = text.match(FOLDER_LINE) ?? [""], prompt = text.slice(line.length).trim()
    if (!line && ANY_FOLDER_LINE.test(text)) throw new Refusal(400, "The folder must be a whole path that begins with /.")
    const [found, old] = await Promise.all([folder, job.folder].map(path => stat(path).then(found => found, () => null)))
    if (!found?.isDirectory()) throw new Refusal(400, `The folder ${folder} doesn't exist.`)
    if (!prompt) throw new Refusal(400, "The text is empty.")
    // The same folder under another name is the same one: what is in it belongs to the new session, too.
    return { newFolder: found.dev === old?.dev && found.ino === old.ino ? job.folder : folder, prompt }
}

const askToApprove = job => send(job, job.manager.id, writeForApproval(job))
const writeForApproval = job => async () => (job.kind === "copy" ? texts.askManagerToVet : texts.askManagerToVerify)(job, await newDecision(job, "approved"))

// What he has written himself is approved already.
async function takeText(job) {
    if (job.byHim) return
    if (!job.manager) {
        const { text, his } = await draftOf(job)
        return saveJob(job, his ?? await ask(job, "approve", { draft: text }, text => readText(job, text)))
    }
    const { his, ...file } = await waitOrAsk(job, {
        who: job.manager, role: "manager", what: "approval", isIt: name => isDecision(job, "approved")(name), draft: await readFile(texts.draft(job), "utf8"),
        write: writeForApproval(job), accept: text => readText(job, text),
    })
    if (his) return saveJob(job, his)
    const answer = await decided(job, "approved", file, "approve", { draft: file.text }, text => readText(job, text))
    await saveJob(job, answer.his ?? await readText(job, answer.text))
}

// The approved text can name a folder whose .agent is just going: whatever the new session put there would go, too.
async function waitForFolder(job) {
    for (let taker = await takerOf(job); taker; taker = await takerOf(job)) {
        stopIfCalledOff(job)
        const text = `Waits until ${taker} is deleted, which takes the .agent of the new folder`
        if (job.text !== text) await saveJob(job, { text })
        await wait(PAUSE)
    }
}

async function start(job) {
    if (!sessionOfId(job.newSession)) await waitForFolder(job)
    if (!await stat(job.newFolder).then(found => found.isDirectory(), () => false)) throw new Error(`The folder ${job.newFolder} isn't there any more.`)
    const { model, effort, mode } = await ownOf(job.session), wrapped = await isWrapped(job.session, transcriptOf(job.session))
    if (!sessionOfId(job.newSession)) {
        await saveJob(job, { startedAt: Date.now() })
        stopIfCalledOff(job)
        const started = await startSession({ id: job.newSession, folder: job.newFolder, model, effort, mode, wrapped, prompt: job.prompt, resume: false, environment })
        if (!started.ok) throw new Error(`Process ${started.held.pid} holds the new session.`)
        await saveJob(job, { started: true })
    }
    const above = job.manager ?? job.distant
    if (above) await setParent(job.newSession, above.id)
    await waitForFirstAnswer(job, job.newSession)
    await saveJob(job, { newTranscript: transcriptOf(job.newSession).file })
}

// Whether the list has anything about the .agent folder that he hasn't seen. Its own records may have grown since his click;
// they are the session's, and what the new session made there stays anyway.
const hasNews = (list, { seen, former, kept, folder }) => list.delete.some(({ kind, path }) => kind === "agent" && !seen.includes(path))
    || list.formerSessions.some(({ id }) => !former.includes(id))
    || list.keep.some(({ path, reason }) => `${path}/`.startsWith(`${folder}/.agent/`) && ![FROM_SUCCESSOR, FOR_SUCCESSOR].includes(reason) && !kept.includes(path))

const successorOf = job => job.newFolder === job.folder ? { id: job.newSession, since: job.startedAt, keepsAgent: keepsAgent(job) } : null

// Whoever confirms the new session reads in the job's record what goes then, by the rule in force and not by what was agreed to at
// the click. It is made anew before the manager is asked and before he is, and when the service starts while a job waits for the answer.
async function foresee(job) {
    const list = await wipeList(job.session, successorOf(job))
    if (!list) throw new Error("The old session isn't there any more.")
    const isLater = ({ kind, path }) => kind === "agent" && !job.agreed.includes(path)
    await saveJob(job, {
        willDelete: list.delete.filter(entry => !isLater(entry)),
        willStay: [...list.delete.filter(isLater).map(({ path }) => ({ path, reason: "It goes only if the owner says so in a further question." })), ...list.keep],
    })
}

async function deleteOld(job) {
    const successor = successorOf(job)
    while (!job.deleting) {
        await waitForFirstAnswer(job, job.newSession)
        const list = await wipeList(job.session, successor)
        if (!list) throw new Error("The old session isn't there any more.")
        if (hasNews(list, job)) {
            const agreed = await ask(job, "list", { list, text: "What would be deleted has changed" }, ({ digest, sharedAgentFolder }) => {
                if (digest !== list.digest) throw new Refusal(409, "This isn't the list that was asked about.")
                return agreedPaths(list, sharedAgentFolder)
            })
            await saveJob(job, { ...seenIn(list), agreed })
        } else {
            const agreed = list.delete.filter(({ kind, path }) => kind !== "agent" || job.agreed.includes(path)).map(({ path }) => path)
            // From the next line on it can't be called off any more: nothing may come between these two.
            stopIfCalledOff(job)
            await saveJob(job, { ...seenIn(list), agreed, process: list.process, projects: list.projects, deleting: true })
        }
    }
    await replaceManager(job.session, job.newSession)
    // The next one can be one of its people, and must not go to the old one.
    setHierarchy(await readHierarchy())
    await replaceStarter(job.session, job.newSession)
    await saveJob(job, { more: alsoStays(await wipeFor(job, successor)) })
}

const writeToConfirm = job => async () => {
    await foresee(job)
    return texts.askManagerToConfirm(job, holderOf(job.newSession), await newDecision(job, "confirmed"))
}
const askToConfirm = async job => {
    await waitForFirstAnswer(job, job.newSession)
    await send(job, job.manager.id, writeToConfirm(job))
}
async function confirm(job) {
    await foresee(job)
    if (!job.manager) return ask(job, "confirm", {})
    const { his, ...file } = await waitOrAsk(job, {
        who: job.manager, role: "manager", what: "confirmation", isIt: name => isDecision(job, "confirmed")(name), write: writeToConfirm(job), accept: () => true, before: () => foresee(job),
    })
    if (!his) await decided(job, "confirmed", file, "confirm", {}, () => true, () => foresee(job))
}

// One on another machine only hears of it: it can't vet a text or confirm here, so he does that himself.
const TO_DISTANT = ["informing", "Its manager on the other machine is told", async job => {
    const isCutOff = job.sending
    await saveJob(job, { sending: true })
    const how = isCutOff ? "may not have heard of it" : await notify(job.distant, wordsOf(job))
    await saveJob(job, { sending: false, untold: ` ${job.distant.name} ${how}.` })
}, "distant", true]

const COPY = [
    ["preparing", "Reading its original goal prompt", prepare],
    ["asking", "Is asked for an updated goal prompt", job => send(job, job.session, () => texts.askForUpdate(job))],
    ["writing", "Its updated goal prompt is awaited", takeDraft, true],
    ["vetting", "Its manager is asked to vet the text", job => job.byHim || askToApprove(job), true],
    ["approving", "The checked text is awaited", takeText],
    ["starting", "The new session starts", start],
    ["telling", "Its manager is told of the new session", job => send(job, job.manager.id, () => texts.tellManager(job, holderOf(job.newSession))), true, true],
    TO_DISTANT,
]
const SWAP = [
    COPY[0],
    ["announcing", "Is told that its manager will ask for its instructions", job => send(job, job.session, () => texts.announce(job)), true],
    ["holding", "Its manager is asked to hold it to its instructions", job => send(job, job.manager.id, () => texts.askManagerToHold(job, holderOf(job.session))), true],
    ["writing", "The text of its instructions is awaited", takeDraft, true],
    ["verifying", "Its manager is asked to verify the text", job => job.byHim || askToApprove(job), true],
    ["reciting", "Is asked to recite its instructions only", job => send(job, job.session, () => texts.askForInstructions(job)), false],
    COPY[4], COPY[5],
    ["presenting", "Its manager is asked to look at the new session", askToConfirm, true],
    ["confirming", "Is to be confirmed that the new session works", confirm],
    ["deleting", "The old session is being deleted", deleteOld],
    ["telling", "Its manager is told of the deletion", job => send(job, job.manager.id, () => notice(job)), true, true],
    TO_DISTANT,
]

// What a copy or swap begins with, or why there can be none.
export function sourceOf(id) {
    const session = sessionOfId(id), manager = session?.manager && managerAs(session.manager)
    if (!session) throw new Refusal(404, "This session isn't known.")
    const { model, effort } = transcriptOf(id) ?? {}
    if (!model || !effort || !session.folder) throw new Refusal(409, "The folder, model or effort of this session isn't known, so no other can be started like it.")
    return { session: id, name: session.name, folder: session.folder, manager: manager?.machine ? null : manager, distant: manager?.machine ? manager : null }
}

// Its successor will work in the folder, so .agent goes only if he said so. If the text names another folder, he is asked about it.
export function agreedIn(list, sharedAgentFolder) {
    const takesAgent = sharedAgentFolder === true, seen = seenIn({ ...list, delete: list.delete.filter(({ kind }) => kind !== "agent" || takesAgent) })
    return { takesAgent, agreed: seen.seen, ...seen }
}

// When its turn comes. For one of several the list must still be the one he saw, but for what the swaps of its people did by waking
// it. One that he started at its box was compared at the click, and is again before the deletion.
async function begin(job) {
    // Looked for at the click already; but the service can have ended before it had.
    const taker = job.taker ?? await takerOf(job)
    if (taker) throw new Error(isTaken(job, taker))
    for (;;) {
        const source = sourceOf(job.session), list = job.kind === "swap" && job.batch ? await wipeList(job.session, null, job.among) : null
        if (!list || list.digest === job.digest || isOnlyWoken(job.session, job.seenList, list)) {
            mayBegin(job)
            stopIfCalledOff(job)
            return saveJob(job, { ...source, ...list && agreedIn(list, job.sharedAgentFolder) })
        }
        await saveJob(job, await ask(job, "list", { list: rememberList(list), text: "What would be deleted has changed" }, ({ digest, sharedAgentFolder }) => {
            if (digest !== list.digest) throw new Refusal(409, "This isn't the list that was asked about.")
            return { digest, sharedAgentFolder, seenList: shownList(job.session, digest), text: "Waits for its turn" }
        }))
    }
}

jobKind("copy", goThrough(COPY, job => `Copied: the new session is ${job.newSession}.`, begin))
jobKind("swap", goThrough(SWAP, job => `Swapped: ${job.newSession} took its place.${job.more ?? ""}`, begin))
