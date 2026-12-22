// Copy and swap: a new session with the goal prompt of an old one, vetted by its manager. A swap then deletes the old one.
import { randomBytes, randomUUID } from "node:crypto"
import { mkdir, stat, writeFile } from "node:fs/promises"
import * as texts from "./copy-texts.js"
import { firstPrompt } from "./first-prompt.js"
import { startSession } from "./gate.js"
import { replaceManager, setParent } from "./hierarchy.js"
import { ask, goThrough, send } from "./job-steps.js"
import { folderOf, jobKind, saveJob } from "./jobs.js"
import { environment, holderOf, sessionOfId, transcriptOf } from "./sessions.js"
import { waitForFile, waitForFirstAnswer } from "./waiting.js"
import { wipeList } from "./wipe-list.js"
import { agreedPaths, notice, wipe } from "./wipe.js"

const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i

const agentOf = job => ({ id: job.session, name: job.name })

async function prepare(job) {
    job.files = folderOf(job.id)
    await mkdir(job.files, { recursive: true, mode: 0o700 })
    await writeFile(texts.original(job), await firstPrompt(transcriptOf(job.session).file))
    const code = () => randomBytes(9).toString("base64url")
    await saveJob(job, { newSession: randomUUID(), approvalCode: code(), confirmationCode: code() })
}

async function takeText(job) {
    const text = job.manager ? await waitForFile(job, texts.approved(job), job.manager) : await ask(job, "approve", { draft: await waitForFile(job, texts.draft(job), agentOf(job)) })
    const [line, folder = job.folder] = text.match(FOLDER_LINE) ?? [""]
    if (!(await stat(folder).then(found => found.isDirectory(), () => false))) throw new Error(`The folder ${folder} doesn't exist.`)
    await saveJob(job, { newFolder: folder, prompt: text.slice(line.length).trim() })
}

async function start(job) {
    const { model, effort, skipsPermissions, fromEditor, ownPrompt } = transcriptOf(job.session)
    if (!sessionOfId(job.newSession)) {
        await saveJob(job, { startedAt: Date.now() })
        const started = await startSession({ id: job.newSession, folder: job.newFolder, model, effort, skipsPermissions, wrapped: fromEditor && !ownPrompt, prompt: job.prompt, resume: false, environment })
        if (!started.ok) throw new Error(`Process ${started.held.pid} holds the new session.`)
    }
    await waitForFirstAnswer(job.newSession)
    if (job.manager) await setParent(job.newSession, job.manager.id)
    await saveJob(job, { newTranscript: transcriptOf(job.newSession).file })
}

// Its own records may have grown since his click; they are the session's. An .agent he hasn't seen in the list he sees first.
async function deleteOld(job) {
    const successor = job.newFolder === job.folder ? { id: job.newSession, since: job.startedAt } : null
    while (!job.deleting) {
        const list = await wipeList(job.session, successor)
        const isNew = list.delete.some(({ kind, path }) => kind === "agent" && !job.seen.includes(path))
        const choice = isNew ? await ask(job, "list", { list }) : null
        if (choice && choice.digest !== list.digest) continue
        const agreed = choice ? agreedPaths(list, choice.sharedAgentFolder) : list.delete.filter(({ kind, path }) => kind !== "agent" || job.agreed.includes(path)).map(({ path }) => path)
        await saveJob(job, { agreed, process: list.process, projects: list.projects, deleting: true })
    }
    await replaceManager(job.session, job.newSession)
    await wipe({ ...job, id: job.session, successor })
}

const confirm = job => job.manager ? waitForFile(job, texts.confirmed(job), job.manager, { mayBeEmpty: true }) : ask(job, "confirm", {})

const COPY = [
    ["preparing", "Reading its original goal prompt", prepare],
    ["asking", "Asked for an updated goal prompt", job => send(job, job.session, () => texts.askForUpdate(job))],
    ["writing", "Writes its updated goal prompt", job => waitForFile(job, texts.draft(job), agentOf(job)), true],
    ["vetting", "Its manager is asked to vet the text", job => send(job, job.manager.id, () => texts.askManagerToVet(job)), true],
    ["approving", "The text is being checked", takeText],
    ["starting", "The new session starts", start],
    ["telling", "Its manager hears of the new session", job => send(job, job.manager.id, () => texts.tellManager(job)), true],
]
const SWAP = [
    COPY[0],
    ["announcing", "Told that its manager will ask for its instructions", job => send(job, job.session, () => texts.announce(job)), true],
    ["holding", "Its manager holds it to its instructions", job => send(job, job.manager.id, () => texts.askManagerToHold(job, holderOf(job.session))), true],
    ["writing", "Recites its instructions, and only those", job => waitForFile(job, texts.draft(job), agentOf(job)), true],
    ["verifying", "Its manager is asked to verify the text", job => send(job, job.manager.id, () => texts.askManagerToVerify(job)), true],
    ["reciting", "Asked to recite its instructions only", job => send(job, job.session, () => texts.askForInstructions(job)), false],
    COPY[4], COPY[5],
    ["presenting", "Its manager looks at the new session", job => send(job, job.manager.id, () => texts.askManagerToConfirm(job)), true],
    ["confirming", "Is to be confirmed that the new session works", confirm],
    ["deleting", "The old session is being deleted", deleteOld],
    ["telling", "Its manager hears of the deletion", job => send(job, job.manager.id, () => notice(job)), true],
]

jobKind("copy", goThrough(COPY, job => `Copied: the new session is ${job.newSession}.`))
jobKind("swap", goThrough(SWAP, job => `Swapped: ${job.newSession} took its place.`))
