// The X: ends one session's process and deletes everything of it. Runs only with the digest of the list he confirmed.
import { rm } from "node:fs/promises"
import { basename, isAbsolute, join, normalize } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { SHOP_HOME } from "./config.js"
import { endSession } from "./gate.js"
import { setParent } from "./hierarchy.js"
import { eraseHistory, HISTORY } from "./history.js"
import { proveGoneAfter } from "./gone.js"
import { ask, calledOff } from "./job-steps.js"
import { finishJob, isGoing, jobKind, mayGoOn, newJob, saveJob, stopIfCalledOff, Stopped } from "./jobs.js"
import { inTurn, mayBegin } from "./line.js"
import { isOldCopy, lockFileOf, movedAs, placesOf } from "./moved.js"
import { notify } from "./notices.js"
import { swapReason, whileTaken } from "./neighbours.js"
import { folderDoubt } from "./own-folder.js"
import { programsIn } from "./processes.js"
import { quoted } from "./quoted.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed } from "./sessions.js"
import { forgetStarter, STARTERS_FILE } from "./starters.js"
import { ADDED, sweep } from "./sweep.js"
import { CalledOff } from "./waiting.js"
import { agentRules, belongings, isOwnPlace, wipeList } from "./wipe-list.js"
import { isOnlyWoken, rememberList, shownList } from "./woken.js"

const ROUNDS = 3 // Jobs the session left running can still write while its folder goes.
const PAUSE = 500
const SHOWN = 3
const UNITS = ["bytes", "kB", "MB", "GB", "TB"]
const SAVE_EVERY = 200
const NO_PROCESS = { begin() {}, take() {} } // of one that is locked: the lock keeps everybody out until all is gone
const WRITTEN_AGAIN = "Something was written there again."

const sizeOf = bytes => {
    if (bytes === 1) return "1 byte"
    const step = bytes < 1000 ? 0 : Math.min(UNITS.length - 1, Math.floor(Math.log10(bytes) / 3))
    return `${(bytes / 1000 ** step).toFixed(step ? 1 : 0)} ${UNITS[step]}`
}
const amount = ({ entries, bytes, isLeast }) => `${isLeast ? "at least " : ""}${entries === 1 ? "1 file" : `${entries.toLocaleString("en")} files and folders`}, ${sizeOf(bytes)}`
const few = (list, word) => `${list.slice(0, SHOWN).join(" ")}${list.length > SHOWN ? ` And ${(list.length - SHOWN).toLocaleString("en")} ${word}.` : ""}`

async function removeOne({ path, kind }, { id, name, folder, projects, successor, act }) {
    mayGoOn()
    if (kind === "lines") return eraseHistory(id, HISTORY)
    if (kind === "entry") return path === STARTERS_FILE ? forgetStarter(id) : setParent(id, undefined)
    const isAgent = kind === "agent" && !successor?.keepsAgent && isAbsolute(folder) && folder === normalize(folder) && path === join(folder, ".agent")
    if (!isAgent && !isOwnPlace(path, id)) throw new Error(`${path} isn't a place of this session; nothing there is touched.`)
    const doubt = isAgent && await folderDoubt(id, folder, projects)
    // The transcript goes last, so all has gone once; what somebody wrote anew stays, and the end tells it.
    if (doubt?.gone) return
    if (doubt) throw new Error(`${path} isn't touched: ${doubt.reason}`)
    const rules = isAgent ? await agentRules(folder, successor) : {}, reason = isAgent && await swapReason(id, folder)
    if (reason) return { entries: 0, bytes: 0, kept: [{ path, reason }] }
    return isAgent ? whileTaken({ id, name, folder }, () => sweep(path, { act, ...rules })) : sweep(path, { act, ...rules })
}

// what: {id, name, folder, process, projects, agreed: the paths he saw, former: the ended sessions he saw, kept: the paths of which he
// saw that they stay, successor: {id, since, keepsAgent} after a swap, gone: how much went before a restart, counted on
// here, save: called several times a second to keep that, proof: refuses unless one that was moved away is gone there}.
// Nothing goes that isn't agreed. Answers what else stayed: [{path, reason}].
export async function wipe({ id, name, folder, process, projects, agreed, former = [], kept = [], successor = null, gone = { entries: 0, bytes: 0 }, save = () => {}, proof = () => proveGoneAfter(id) }) {
    let savedAt = Date.now()
    let refused = new Map() // path: why it couldn't go in the last round
    const surprises = new Set() // the same of every round: no list had said it, so he sees it before the conversation goes
    // What goes last, and only when all before it is gone: as long as its transcript is there, the session is seen and he can click again.
    // The lock of a lost one comes even after that.
    const placeIn = path => path === lockFileOf(id) ? 2 : isTranscript(path) ? 1 : 0
    const lock = join(SHOP_HOME, "locks", id), isAgent = path => path === join(folder ?? "", ".agent"), isTranscript = path => basename(path) === `${id}.jsonl` || isOldCopy(path, id)
    // One that was moved away when he agreed: nothing of it goes unless it still is, and its container has been asked in that moment. It can
    // come back at any time, and the lock alone keeps nobody from that.
    const isMoved = agreed.includes(lockFileOf(id))
    const mustStillBeLocked = async () => {
        if (isMoved && (await movedAs(id))?.state !== "away") throw new Error("Nothing more is deleted: this session isn't on another machine any more, or is on its way.")
    }
    const mustBeAway = async () => {
        await mustStillBeLocked()
        if (isMoved) await proof()
    }
    const now = async () => {
        const { found, keep } = await belongings({ id, folder, pid: process?.pid, projects, former, successor })
        const left = found.filter(({ path }) => agreed.includes(path)), stays = keep.filter(({ path }) => agreed.includes(path) && !isAgent(path) || surprises.has(path) || isOldCopy(path, id))
        return { left, stays, more: keep.filter(entry => !stays.includes(entry) && !kept.includes(entry.path)) }
    }
    const remove = async entry => {
        const before = { ...gone }, count = ({ entries, bytes }) => Object.assign(gone, { entries: before.entries + entries, bytes: before.bytes + bytes })
        const act = found => {
            count(found)
            mayGoOn()
            if (Date.now() - savedAt < SAVE_EVERY) return
            savedAt = Date.now()
            save()
        }
        const done = await removeOne(entry, { id, name, folder, projects, successor, act })
        if (done) count(done)
        for (const { path, reason } of done?.kept ?? []) if (!kept.includes(path)) refused.set(path, reason)
        for (const path of refused.keys()) surprises.add(path)
    }
    // Why each thing that should have gone is still there, in words.
    const reasons = async ({ left, stays }) => {
        const found = left.flatMap(({ path }) => {
            const inside = [...refused].filter(([other]) => other === path || other.startsWith(`${path}/`))
            return inside.length ? inside.map(([path, reason]) => ({ path, reason })) : [{ path, reason: WRITTEN_AGAIN }]
        })
        const isWritten = found.some(({ path, reason }) => [WRITTEN_AGAIN, ADDED].includes(reason) && path.startsWith(join(folder ?? "", ".agent")))
        const programs = isWritten ? await programsIn(join(folder, ".agent")) : []
        return few([...stays, ...found].map(({ path, reason }) => `${path}: ${reason}`), "more") + (programs.length ? ` In there works ${programs.slice(0, SHOWN).join(", ")}.` : "")
    }
    const work = async () => {
        mayGoOn()
        await mustBeAway()
        await endSession(id, process, isMoved ? NO_PROCESS : null)
        for (let round = 0; round < ROUNDS; round++) {
            const before = await now()
            if (round && before.left.length) await wait(PAUSE * round)
            refused = new Map()
            for (const place of [0, 1, 2]) {
                if (place === 2 && !isMoved) break
                const { left, stays } = place ? await now() : before
                if (place && [...left, ...stays].some(({ path }) => placeIn(path) < place)) break
                for (const entry of left.filter(({ path }) => placeIn(path) === place)) {
                    await mustBeAway()
                    await remove(entry)
                }
            }
        }
    }
    const doubt = await folderDoubt(id, folder, projects)
    if (doubt && !doubt.gone) throw new Error(`Nothing is deleted: ${doubt.reason}`)
    // The transcript goes last: without one all was done before a restart, and nothing more is touched.
    const failure = doubt ? null : await work().then(() => null, error => error)
    await rm(lock, { force: true })
    // Cut off between the transcript and the lock of a lost one.
    if (doubt && isMoved && await movedAs(id)) {
        await mustStillBeLocked()
        for (const path of placesOf(id)) if (agreed.includes(path)) await sweep(path, { act: mayGoOn })
    }
    if (failure && !(failure instanceof Stopped)) throw failure
    const { left, stays, more } = await now(), rest = left.length + stays.length
    if (failure) throw new Stopped(`Stopped halfway, because "buttons" was switched off. Deleted so far: ${amount(gone)}. Nothing goes on by itself.`)
    // Without a transcript the session can't be clicked again, so what somebody wrote anew is no failure but told.
    if (![...left, ...stays].some(({ path }) => isTranscript(path))) return [...more, ...stays, ...left.map(({ path }) => ({ path, reason: doubt?.reason ?? WRITTEN_AGAIN }))]
    // The conversation goes last, so what holds it up is named, not itself.
    const first = Math.min(...[...left, ...stays].map(({ path }) => placeIn(path))), holding = entries => entries.filter(({ path }) => placeIn(path) === first)
    if (rest) throw new Error(`Not finished. Deleted: ${amount(gone)}. Still there: ${await reasons({ left: holding(left), stays: holding(stays) })}${first ? "" : " The conversation goes last, so it is still there, too."}`)
    return more
}

// The deletion of a job. What went between the last saving and a restart isn't known, so from then on the number is the least.
export async function wipeFor(job, successor = null) {
    job.gone = job.gone ? { ...job.gone, isLeast: true } : { entries: 0, bytes: 0 }
    // On a full disk the deletion goes on all the same; only the count isn't kept.
    const save = () => saveJob(job).catch(error => console.error(`The count of ${job.name} isn't saved: ${error.message}`))
    await save()
    return wipe({ ...job, id: job.session, successor, save })
}

export const alsoStays = more => more.length ? ` What the list didn't say: ${few(more.map(({ path, reason }) => `${path} stays. ${reason}`), "more")}` : ""

// To a manager, of one session or of several at once.
export const notice = one => Array.isArray(one) && one.length > 1 ? ofSeveral(one) : ofOne([one].flat()[0])
const ofSeveral = all => `Your sessions ${all.map(({ name, session, folder }) => `${quoted(name)} (${session}, folder ${quoted(folder)})`).join(", ")} were permanently deleted by the owner in agent-shop, with their logs and their .agent folders where no other session needs them.`
const ofOne = ({ name, session, folder }) => `Your session ${quoted(name)} (${session}, folder ${quoted(folder)}) was permanently deleted by the owner in agent-shop, with its logs and its .agent folder where no other session needs it.`

// One of several that he confirmed together. Its list is made anew when its turn comes; if it isn't exactly the one he saw, he is asked
// at its box, and the others go on. Its manager hears of all together (batches.js).
async function wipeInTurn(job) {
    while (job.step === "queued") {
        const list = await wipeList(job.session, null, { later: job.among.later })
        if (!list) throw new Error("This session isn't there any more.")
        if (list.digest === job.digest || isOnlyWoken(job.session, job.seenList, list)) {
            const { folder, process, manager, projects } = list, agreed = agreedPaths(list, job.sharedAgentFolder)
            mayBegin(job)
            // From the next line on it can't be called off any more: nothing may come between these two.
            stopIfCalledOff(job)
            await saveJob(job, { step: "deleting", text: "Deleting", folder, process, manager, projects, agreed, ...seenIn(list) })
        } else await saveJob(job, await ask(job, "list", { list: rememberList(list), text: "What would be deleted has changed" }, ({ digest, sharedAgentFolder }) => {
            if (digest !== list.digest) throw new Refusal(409, "This isn't the list that was asked about.")
            agreedPaths(list, sharedAgentFolder)
            return { digest, seenList: shownList(job.session, digest), sharedAgentFolder, text: "Waits for its turn" }
        }))
    }
    if (job.step === "deleting") await saveJob(job, { more: alsoStays(await wipeFor(job)), step: "telling" })
    await finishJob(job, `${job.name} is deleted: ${amount(job.gone)}.${job.more}`)
}

jobKind("wipe", async job => {
    const { name, manager } = job
    if (job.batch) return inTurn(job, () => wipeInTurn(job), error => Promise.reject(error)).catch(error => {
        if (!(error instanceof CalledOff)) throw error
        return calledOff(job)
    })
    if (job.step === "new") await saveJob(job, { step: "deleting", text: "Deleting" })
    if (job.step === "deleting") {
        const more = await wipeFor(job)
        await saveJob(job, { more: alsoStays(more), step: "telling", text: manager ? `Telling ${manager.name}` : "" })
    }
    // A notice that a restart cut off isn't sent twice; the page says that it may be missing.
    if (!manager || job.sending) return finishJob(job, `${name} is deleted: ${amount(job.gone)}.${manager ? ` ${manager.name} may not have heard of it.` : ""}${job.more}`)
    if (!allowed.buttons) return finishJob(job, `${name} is deleted: ${amount(job.gone)}. ${manager.name} isn't told: "buttons" is switched off.${job.more}`)
    if (isGoing(manager.id)) return finishJob(job, `${name} is deleted: ${amount(job.gone)}. ${manager.name} isn't told, because it is being deleted itself.${job.more}`)
    await saveJob(job, { sending: true })
    const told = await notify(manager, notice(job))
    await finishJob(job, `${name} is deleted: ${amount(job.gone)}. ${manager.name} ${told}.${job.more}`)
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
