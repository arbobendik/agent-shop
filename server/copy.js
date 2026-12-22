// Copy and swap: a new session with the goal prompt of an old one, vetted by its manager. A swap then deletes the old one.
import { randomUUID } from "node:crypto"
import { mkdir, stat, writeFile } from "node:fs/promises"
import { basename } from "node:path"
import { isDecision, isManagers, newDecision } from "./approvals.js"
import * as texts from "./copy-texts.js"
import { firstPrompt } from "./first-prompt.js"
import { isWrapped, startSession } from "./gate.js"
import { replaceManager, setParent } from "./hierarchy.js"
import { ask, goThrough, send } from "./job-steps.js"
import { folderOf, jobKind, saveJob, stopIfCalledOff } from "./jobs.js"
import { Refusal } from "./requests.js"
import { environment, holderOf, sessionOfId, transcriptOf } from "./sessions.js"
import { waitForFile, waitForFirstAnswer } from "./waiting.js"
import { FROM_SUCCESSOR, wipeList } from "./wipe-list.js"
import { agreedPaths, alsoStays, notice, seenIn, wipe } from "./wipe.js"

const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i

const ANY_FOLDER_LINE = /^folder:/i

const agentOf = job => ({ id: job.session, name: job.name })

async function prepare(job) {
    job.files = folderOf(job.id)
    await mkdir(job.files, { recursive: true, mode: 0o700 })
    await writeFile(texts.original(job), await firstPrompt(transcriptOf(job.session).file))
    await saveJob(job, { newSession: randomUUID() })
}

const draftOf = job => waitForFile(job, name => name === basename(texts.draft(job)), agentOf(job))

// What the manager's transcript doesn't show as its own work the owner decides himself.
const notShown = job => `The transcript of ${job.manager.name} doesn't show that it wrote this itself, so please decide`

// {newFolder, prompt} of an approved text, or a Refusal, so that he can correct his answer.
async function readText(job, text) {
    const [line, folder = job.folder] = text.match(FOLDER_LINE) ?? [""], prompt = text.slice(line.length).trim()
    if (!line && ANY_FOLDER_LINE.test(text)) throw new Refusal(400, "The folder must be a whole path that begins with /.")
    if (!(await stat(folder).then(found => found.isDirectory(), () => false))) throw new Refusal(400, `The folder ${folder} doesn't exist.`)
    if (!prompt) throw new Refusal(400, "The text is empty.")
    return { newFolder: folder, prompt }
}

async function takeText(job) {
    const askHim = more => ask(job, "approve", more, text => readText(job, text))
    if (!job.manager) return saveJob(job, await askHim({ draft: (await draftOf(job)).text }))
    const file = await waitForFile(job, isDecision(job, "approved"), job.manager)
    await saveJob(job, await isManagers(job, "approved", file) ? await readText(job, file.text) : await askHim({ draft: file.text, text: notShown(job) }))
}

async function start(job) {
    const { model, effort, skipsPermissions } = transcriptOf(job.session), wrapped = await isWrapped(job.session, transcriptOf(job.session))
    if (!sessionOfId(job.newSession)) {
        await saveJob(job, { startedAt: Date.now() })
        stopIfCalledOff(job)
        const started = await startSession({ id: job.newSession, folder: job.newFolder, model, effort, skipsPermissions, wrapped, prompt: job.prompt, resume: false, environment })
        if (!started.ok) throw new Error(`Process ${started.held.pid} holds the new session.`)
        await saveJob(job, { started: true })
    }
    if (job.manager) await setParent(job.newSession, job.manager.id)
    await waitForFirstAnswer(job, job.newSession)
    await saveJob(job, { newTranscript: transcriptOf(job.newSession).file })
}

// Whether the list has anything about the .agent folder that he hasn't seen. Its own records may have grown since his click;
// they are the session's, and what the new session made there stays anyway.
const hasNews = (list, { seen, former, kept, folder }) => list.delete.some(({ kind, path }) => kind === "agent" && !seen.includes(path))
    || list.formerSessions.some(({ id }) => !former.includes(id))
    || list.keep.some(({ path, reason }) => `${path}/`.startsWith(`${folder}/.agent/`) && reason !== FROM_SUCCESSOR && !kept.includes(path))

async function deleteOld(job) {
    const successor = job.newFolder === job.folder ? { id: job.newSession, since: job.startedAt } : null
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
    await saveJob(job, { more: alsoStays(await wipe({ ...job, id: job.session, successor })) })
}

const askToConfirm = async job => {
    await waitForFirstAnswer(job, job.newSession)
    await send(job, job.manager.id, async () => texts.askManagerToConfirm(job, holderOf(job.newSession), await newDecision(job, "confirmed")))
}
async function confirm(job) {
    if (!job.manager) return ask(job, "confirm", {})
    const file = await waitForFile(job, isDecision(job, "confirmed"), job.manager)
    if (!await isManagers(job, "confirmed", file)) await ask(job, "confirm", { text: notShown(job) })
}

const COPY = [
    ["preparing", "Reading its original goal prompt", prepare],
    ["asking", "Asked for an updated goal prompt", job => send(job, job.session, () => texts.askForUpdate(job))],
    ["writing", "Writes its updated goal prompt", draftOf, true],
    ["vetting", "Its manager is asked to vet the text", job => send(job, job.manager.id, async () => texts.askManagerToVet(job, await newDecision(job, "approved"))), true],
    ["approving", "The text is being checked", takeText],
    ["starting", "The new session starts", start],
    ["telling", "Its manager hears of the new session", job => send(job, job.manager.id, () => texts.tellManager(job, holderOf(job.newSession))), true, true],
]
const SWAP = [
    COPY[0],
    ["announcing", "Told that its manager will ask for its instructions", job => send(job, job.session, () => texts.announce(job)), true],
    ["holding", "Its manager holds it to its instructions", job => send(job, job.manager.id, () => texts.askManagerToHold(job, holderOf(job.session))), true],
    ["writing", "Recites its instructions, and only those", draftOf, true],
    ["verifying", "Its manager is asked to verify the text", job => send(job, job.manager.id, async () => texts.askManagerToVerify(job, await newDecision(job, "approved"))), true],
    ["reciting", "Asked to recite its instructions only", job => send(job, job.session, () => texts.askForInstructions(job)), false],
    COPY[4], COPY[5],
    ["presenting", "Its manager looks at the new session", askToConfirm, true],
    ["confirming", "Is to be confirmed that the new session works", confirm],
    ["deleting", "The old session is being deleted", deleteOld],
    ["telling", "Its manager hears of the deletion", job => send(job, job.manager.id, () => notice(job)), true, true],
]

jobKind("copy", goThrough(COPY, job => `Copied: the new session is ${job.newSession}.`))
jobKind("swap", goThrough(SWAP, job => `Swapped: ${job.newSession} took its place.${job.more ?? ""}`))
