// The X: ends one session's process and deletes everything of it. Runs only with the digest of the list he confirmed.
import { rm } from "node:fs/promises"
import { isAbsolute, join, normalize } from "node:path"
import { SHOP_HOME } from "./config.js"
import { endSession } from "./gate.js"
import { setParent } from "./hierarchy.js"
import { eraseHistory, HISTORY } from "./history.js"
import { finishJob, jobKind, newJob, saveJob } from "./jobs.js"
import { deliver } from "./messages.js"
import { Refusal, sendJson } from "./requests.js"
import { sweep } from "./sweep.js"
import { agentRules, belongings, isOwnPlace, wipeList } from "./wipe-list.js"

const ROUNDS = 3 // Jobs the session left running can still write while its folder goes.

async function removeOne({ path, kind }, { id, folder }) {
    if (kind === "lines") return eraseHistory(id, HISTORY)
    if (kind === "entry") return setParent(id, undefined)
    const isAgent = kind === "agent" && isAbsolute(folder) && folder === normalize(folder) && path === join(folder, ".agent")
    if (!isAgent && !isOwnPlace(path, id)) throw new Error(`${path} isn't a place of this session; nothing there is touched.`)
    await sweep(path, { act: () => {}, ...isAgent ? await agentRules(folder) : {} })
}

// what: {id, folder, process, projects, agreed: the paths he saw}. Nothing goes that isn't among them.
export async function wipe({ id, folder, process, projects, agreed }) {
    const lock = join(SHOP_HOME, "locks", id)
    const failure = await (async () => {
        await endSession(id, process)
        const left = async () => (await belongings({ id, folder, pid: process?.pid, projects })).found.filter(({ path }) => agreed.includes(path))
        for (let round = 0; round < ROUNDS; round++) for (const entry of await left()) await removeOne(entry, { id, folder })
        const rest = await left()
        if (rest.length) throw new Error(`Still there: ${rest.map(({ path }) => path).join(", ")}`)
    })().then(() => null, error => error)
    await rm(lock, { force: true })
    if (failure) throw failure
}

const notice = ({ name, session, folder }) => `Your session ${name} (${session}, folder ${folder}) was permanently deleted by the owner in agent-shop, with its logs and its .agent folder where no other session needs it.`

jobKind("wipe", async job => {
    const { name, manager } = job
    if (job.step === "new") await saveJob(job, { step: "deleting", text: "Deleting" })
    if (job.step === "deleting") {
        await wipe({ ...job, id: job.session })
        await saveJob(job, { step: "telling", text: manager ? `Telling ${manager.name}` : "" })
    }
    // A notice that a restart cut off isn't sent twice; the page says that it may be missing.
    if (!manager || job.sending) return finishJob(job, `${name} is deleted.${manager ? ` ${manager.name} may not have heard of it.` : ""}`)
    await saveJob(job, { sending: true })
    const told = await deliver(manager.id, notice(job)).then(({ delivered }) => delivered ? "is told" : "will read it after the running step", error => `isn't told: ${error.message}`)
    await finishJob(job, `${name} is deleted. ${manager.name} ${told}.`)
})

// The paths he agreed to. Whether an .agent that ended sessions used, too, goes as well is a choice he has to make.
export function agreedPaths(list, sharedAgentFolder) {
    const shared = list.formerSessions.length > 0 && list.delete.some(({ kind }) => kind === "agent")
    if (shared && typeof sharedAgentFolder !== "boolean") throw new Refusal(400, "Say whether the .agent folder shared with ended sessions goes, too.")
    return list.delete.filter(({ kind }) => kind !== "agent" || !shared || sharedAgentFolder).map(({ path }) => path)
}

export async function startWipe(request, response, [, id], { digest, sharedAgentFolder }) {
    const list = await wipeList(id)
    if (!list) throw new Refusal(404, "This session isn't known.")
    if (list.digest !== digest) return sendJson(response, 409, { error: "What would be deleted has changed. Look at the new list.", ...list })
    const { name, folder, process, manager, projects } = list
    const job = await newJob("wipe", { session: id, name, folder, process, manager, projects, agreed: agreedPaths(list, sharedAgentFolder) })
    sendJson(response, 200, { job: job.id })
}
