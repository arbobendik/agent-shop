// The X: ends one session's process and deletes everything of it. Runs only with the digest of the list he confirmed.
import { rm } from "node:fs/promises"
import { basename, isAbsolute, join, normalize } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { SHOP_HOME } from "./config.js"
import { endSession } from "./gate.js"
import { setParent } from "./hierarchy.js"
import { eraseHistory, HISTORY } from "./history.js"
import { finishJob, jobKind, mayGoOn, newJob, saveJob, Stopped } from "./jobs.js"
import { deliver } from "./messages.js"
import { folderDoubt } from "./own-folder.js"
import { quoted } from "./quoted.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed } from "./sessions.js"
import { forgetStarter, STARTERS_FILE } from "./starters.js"
import { sweep } from "./sweep.js"
import { agentRules, belongings, isOwnPlace, wipeList } from "./wipe-list.js"

const ROUNDS = 3 // Jobs the session left running can still write while its folder goes.
const PAUSE = 500
const SHOWN = 3

async function removeOne({ path, kind }, { id, folder, projects, successor }) {
    mayGoOn()
    if (kind === "lines") return eraseHistory(id, HISTORY)
    if (kind === "entry") return path === STARTERS_FILE ? forgetStarter(id) : setParent(id, undefined)
    const isAgent = kind === "agent" && !successor?.keepsAgent && isAbsolute(folder) && folder === normalize(folder) && path === join(folder, ".agent")
    if (!isAgent && !isOwnPlace(path, id)) throw new Error(`${path} isn't a place of this session; nothing there is touched.`)
    const doubt = isAgent && await folderDoubt(id, folder, projects)
    // The transcript goes last, so all has gone once; what somebody wrote anew stays, and the end tells it.
    if (doubt?.gone) return
    if (doubt) throw new Error(`${path} isn't touched: ${doubt.reason}`)
    await sweep(path, { act: mayGoOn, ...isAgent ? await agentRules(folder, successor) : {} })
}

// what: {id, folder, process, projects, agreed: the paths he saw, former: the ended sessions he saw, kept: the paths of which he
// saw that they stay, successor: {id, since, keepsAgent} after a swap}. Nothing goes that isn't agreed. Answers what else stayed: [{path, reason}].
export async function wipe({ id, folder, process, projects, agreed, former = [], kept = [], successor = null }) {
    const lock = join(SHOP_HOME, "locks", id), isAgent = path => path === join(folder ?? "", ".agent"), isTranscript = path => basename(path) === `${id}.jsonl`
    const now = async () => {
        const { found, keep } = await belongings({ id, folder, pid: process?.pid, projects, former, successor })
        const left = found.filter(({ path }) => agreed.includes(path)), stays = keep.filter(({ path }) => agreed.includes(path) && !isAgent(path))
        return { left, stays, more: keep.filter(entry => !stays.includes(entry) && !kept.includes(entry.path)) }
    }
    const work = async () => {
        mayGoOn()
        await endSession(id, process)
        for (let round = 0; round < ROUNDS; round++) {
            const { left } = await now()
            if (round && left.length) await wait(PAUSE * round)
            for (const entry of left.filter(({ path }) => !isTranscript(path))) await removeOne(entry, { id, folder, projects, successor })
            // As long as its transcript is there, the session is seen and he can click again.
            const rest = await now()
            if ([...rest.left, ...rest.stays].every(({ path }) => isTranscript(path))) for (const entry of rest.left) await removeOne(entry, { id, folder, projects, successor })
        }
    }
    const doubt = await folderDoubt(id, folder, projects)
    if (doubt && !doubt.gone) throw new Error(`Nothing is deleted: ${doubt.reason}`)
    // The transcript goes last: without one all was done before a restart, and nothing more is touched.
    const failure = doubt ? null : await work().then(() => null, error => error)
    await rm(lock, { force: true })
    if (failure && !(failure instanceof Stopped)) throw failure
    const { left, stays, more } = await now(), rest = left.length + stays.length
    if (failure) throw new Stopped(`Stopped halfway, because "buttons" was switched off: ${agreed.length - rest} of ${agreed.length} gone. Nothing goes on by itself.`)
    // Without a transcript the session can't be clicked again, so what somebody wrote anew is no failure but told.
    if (![...left, ...stays].some(({ path }) => isTranscript(path))) return [...more, ...stays, ...left.map(({ path }) => ({ path, reason: doubt?.reason ?? "Something was written there again." }))]
    if (rest) throw new Error(`${agreed.length - rest} of ${agreed.length} gone. Still there: ${[...left.map(({ path }) => path), ...stays.map(({ path, reason }) => `${path} (${reason})`)].join(", ")}`)
    return more
}

export const alsoStays = more => more.length ? ` What the list didn't say: ${more.slice(0, SHOWN).map(({ path, reason }) => `${path} stays. ${reason}`).join(" ")}${more.length > SHOWN ? ` And ${more.length - SHOWN} more.` : ""}` : ""

export const notice = ({ name, session, folder }) => `Your session ${quoted(name)} (${session}, folder ${quoted(folder)}) was permanently deleted by the owner in agent-shop, with its logs and its .agent folder where no other session needs it.`

jobKind("wipe", async job => {
    const { name, manager } = job
    if (job.step === "new") await saveJob(job, { step: "deleting", text: "Deleting" })
    if (job.step === "deleting") {
        const more = await wipe({ ...job, id: job.session })
        await saveJob(job, { more: alsoStays(more), step: "telling", text: manager ? `Telling ${manager.name}` : "" })
    }
    // A notice that a restart cut off isn't sent twice; the page says that it may be missing.
    if (!manager || job.sending) return finishJob(job, `${name} is deleted.${manager ? ` ${manager.name} may not have heard of it.` : ""}${job.more}`)
    if (!allowed.buttons) return finishJob(job, `${name} is deleted. ${manager.name} isn't told: "buttons" is switched off.${job.more}`)
    await saveJob(job, { sending: true })
    const told = await deliver(manager.id, notice(job), { wanted: () => allowed.buttons }).then(({ delivered }) => delivered ? "is told" : "will read it after the running step", error => `isn't told: ${error.message}`)
    await finishJob(job, `${name} is deleted. ${manager.name} ${told}.${job.more}`)
})

// The paths he agreed to. Whether an .agent that ended sessions used, too, goes as well is a choice he has to make; without
// them it goes unless he says no.
export function agreedPaths(list, sharedAgentFolder) {
    const shared = list.formerSessions.length > 0 && list.delete.some(({ kind }) => kind === "agent")
    if (shared && typeof sharedAgentFolder !== "boolean") throw new Refusal(400, "Say whether the .agent folder shared with ended sessions goes, too.")
    return list.delete.filter(({ kind }) => kind !== "agent" || sharedAgentFolder !== false).map(({ path }) => path)
}

// What he has seen in a list, for the comparison with what lies there later.
export const seenIn = list => ({ seen: list.delete.map(({ path }) => path), former: list.formerSessions.map(({ id }) => id), kept: list.keep.map(({ path }) => path) })

export async function startWipe(request, response, [, id], { digest, sharedAgentFolder }) {
    const list = await wipeList(id)
    if (!list) throw new Refusal(404, "This session isn't known.")
    if (list.digest !== digest) return sendJson(response, 409, { error: "What would be deleted has changed. Look at the new list.", ...list })
    const { name, folder, process, manager, projects } = list
    const job = await newJob("wipe", { session: id, name, folder, process, manager, projects, agreed: agreedPaths(list, sharedAgentFolder), ...seenIn(list) })
    sendJson(response, 200, { job: job.id })
}
