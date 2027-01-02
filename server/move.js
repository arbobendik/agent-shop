// Moves a session with its folder to another machine, or back. What must always hold: it never runs on both. The source is locked before
// anything is carried, and the target from its first file on. The record says "handed over" before the target is unlocked. Before that
// a failure unlocks the source, and the record says so first; after it nothing goes back by itself.
import { setTimeout as wait } from "node:timers/promises"
import { carry, endCarry } from "./carry.js"
import { changedFiles, takeFiles, whatBecame } from "./changed-files.js"
import { goneAfter } from "./containers.js"
import { finishJob, jobKind, mayGoOn, saveJob, stopIfCalledOff, stoppers } from "./jobs.js"
import { ask } from "./job-steps.js"
import { aside, inTurn, mayBegin } from "./line.js"
import { askSide, Away, canAsk, Gone, loadOf, mustBeSame, sessionAt } from "./move-sides.js"
import { forgetLeft } from "./left.js"
import { clearMoved, movedAs, putLeftAside, setMoved } from "./moved.js"
import { mustBeFree } from "./others.js"
import { onChange, sessionOfId } from "./sessions.js"
import { CalledOff, held } from "./waiting.js"

const PAUSES = { first: 1000, longest: 30_000 }
const SAID_EVERY = 1000
const ASKED_AGAIN = 1000
const LOOK_EVERY = 500
const SPEAKS_WITHIN = 15 * 60_000
const STOPPED_FOR = 5000
// What `surely` ends with when he lets the copy here go on instead.
export const BACK = "back"
class Back extends Error {}

const at = (job, step, text, more) => saveJob(job, { step, text, words: text, needs: null, ...more })
const place = job => job.to ?? "this computer"

const pauseFor = (job, time) => held(job, {}, resolve => {
    const timer = setTimeout(resolve, time)
    return () => clearTimeout(timer)
})

// Asks a side until it can be reached; the connection can be lost at any moment, for as long as it takes.
async function reached(job, side, step, body) {
    for (let pause = PAUSES.first, goneSince = null; ; pause = Math.min(2 * pause, PAUSES.longest)) {
        const { answer, error } = await askSide(job, side, step, body).then(answer => ({ answer }), error => ({ error }))
        if (!error) return answer
        if (!(error instanceof Away)) throw error
        goneSince = error instanceof Gone ? goneSince ?? Date.now() : null
        if (goneSince && Date.now() - goneSince > goneAfter(job.machine)) throw error
        await saveJob(job, { text: goneSince ? `Looks for its container on ${job.machine}` : `Waits until ${job.machine} can be reached again` })
        await pauseFor(job, goneSince ? PAUSES.first : pause)
    }
}

const endOfTurn = job => held(job, {}, resolve => {
    const look = () => !["busy", "waiting"].includes(sessionAt(job, "source")?.state) && resolve()
    const timer = setInterval(look, LOOK_EVERY), stop = onChange(look)
    look()
    return () => {
        clearInterval(timer)
        stop()
    }
})

// Ends it at the source and locks it there. Answers the list of what it has then.
async function takeLeave(job) {
    for (let wasBusy = false; ;) {
        const text = "Waits for the end of its turn"
        if (!["leaving", "carrying"].includes(job.step)) {
            await at(job, "waiting", text)
            // The others go on meanwhile: it can take long.
            await aside(job, async () => {
                // What the page sees can be a moment behind what its side says.
                if (wasBusy) await pauseFor(job, ASKED_AGAIN)
                await endOfTurn(job)
            })
            await at(job, "waiting", text)
            stopIfCalledOff(job)
            mayGoOn()
            await at(job, "leaving", "Is being ended", { isLocked: true })
        }
        const left = await reached(job, "source", "leave", { machine: job.to, container: job.container, seen: job.seen })
        if (left.moved?.state === "leaving") return left
        if (!left.isBusy && !left.unseen) throw new Error(`${job.machine} didn't let it go.`)
        wasBusy = Boolean(left.isBusy)
        job.step = "waiting"
        if (left.unseen) await saveJob(job, { seen: await ask(job, "processes", { processes: left.unseen, text: "Other processes would end with it than you have seen" }) })
    }
}

async function handOver(job) {
    if (job.step === "queued") mayBegin(job)
    // Before it is ended there for nothing. What counts is asked below, of the folder that is really carried.
    const shown = sessionAt(job, "source")?.folder
    if (job.to === null && shown) await mustBeFree(shown, job.session)
    const left = await takeLeave(job), load = await loadOf(job, left)
    if (job.to === null) {
        const { state = null, folder = null } = await movedAs(job.session) ?? {}
        if (job.hereWas === undefined) await saveJob(job, { hereWas: state })
        // Looked at anew after a restart: that one can have come between the two.
        if (state !== "arriving") await setMoved(job.session, "arriving", { machine: job.machine, container: job.container, folder: folder ?? left.folder, sent: load.sent })
    }
    await endCarry(job.carrier)
    await at(job, "carrying", job.to === null ? "Its files are being carried" : `Its container on ${job.to} is made ready`, { ended: left.moved.ended, lastActivity: left.lastActivity, folder: left.folder })
    stopIfCalledOff(job)
    if (job.to === null) await mustBeFree(load.folder, job.session)
    let saidAt = 0
    const { done, error } = await carry(job.machine, job.to === null ? "fetch" : "send", load, {
        async onStart({ pid, start, stop }) {
            stoppers.set(job.id, stop)
            await saveJob(job, { carrier: { pid, start } })
            if (job.calledOff) stop()
        },
        async onLine({ text, bytes, of, container }) {
            // What is there from then on has to go again if this fails.
            if (typeof container === "string" && container !== job.container) await saveJob(job, { container })
            const said = typeof text === "string" ? text.slice(0, 200) : job.text
            if (Date.now() - saidAt < SAID_EVERY && said === job.text || job.calledOff) return
            saidAt = Date.now()
            await saveJob(job, { text: said, ...Number(of) > 0 ? { bytes: Number(bytes) || 0, of: Number(of) } : { bytes: undefined, of: undefined } })
        },
    }).then(done => ({ done }), error => ({ error }))
    stoppers.delete(job.id)
    if (error) throw error
    // A container from an earlier try can have an old one.
    if (job.to !== null) {
        job.container = done.container ?? job.container
        mustBeSame(job.machine, await reached(job, "target", "list"))
        stopIfCalledOff(job)
    }
    const notice = job.to === null ? await changedFiles(done.notice) : null
    // The point of no return. He can have called it off in this moment, and then it was too late.
    await at(job, "arriving", `Arrives on ${place(job)}`, { handedOver: true, calledOff: false, container: done.container ?? job.container, carrier: null, notice })
}

// Answers why its container stays, or "". It does as long as another session is in it.
const dropped = (job, load) => carry(job.machine, "drop", load).then(() => forgetLeft(job.machine, job.container)).then(() => "", ({ message }) => message)

// Nobody has it but the source, so it goes on there.
async function goBack(job) {
    const isGone = job.isLocked && await reached(job, "source", "stay").then(() => false, error => error instanceof Gone || Promise.reject(error))
    if (job.hereWas !== undefined) {
        // An interrupted program can have left its conversation here: then it stays locked, and out of sight.
        const isLeft = Boolean(sessionOfId(job.session))
        await putLeftAside(job.session)
        if (job.hereWas || isLeft) await setMoved(job.session, "away", { machine: job.machine, container: job.container, folder: job.folder })
        else await clearMoved(job.session)
    }
    const isSent = job.to !== null && job.container, load = { session: job.session, to: "there", container: job.container, folder: job.folder, paths: [] }
    const why = isSent && await dropped(job, load), rest = why ? ` What was there already stays: ${why}` : ""
    const stays = isGone ? `What was here when ${job.name} left lies in moved/${job.session}.records.` : `${job.name} stays ${job.to === null ? `on ${job.machine}` : "here"}.${rest}`
    if (job.isBack) return finishJob(job, `${job.name} is here as it was when it left.${rest}`, "off")
    if (job.isOff) return finishJob(job, `Called off. ${stays}`, "off")
    throw new Error(`${job.why} ${stays}`)
}

// Whatever goes wrong now, he decides when it is tried again; both sides stay as they are until then.
async function surely(job, work) {
    for (;;) {
        const { answer, error } = await work().then(answer => ({ answer }), error => ({ error }))
        if (!error) return answer
        // Nobody else can go on with it then, but only he decides that, see lost.js.
        const said = await ask(job, "again", { text: error.message, canGoBack: job.to !== null && error instanceof Gone })
        await saveJob(job, { text: job.words, canGoBack: undefined })
        if (said === BACK) throw new Back("")
    }
}

// It is there as it left, and if it was to go on, it has answered.
async function confirm(job) {
    for (let end = Date.now() + SPEAKS_WITHIN, stoppedAt = null; ; await wait(LOOK_EVERY)) {
        if (!canAsk(job, "target")) {
            await reached(job, "target", "list")
            await saveJob(job, { text: job.words })
            // What it says meanwhile isn't heard, so that time doesn't count.
            end = Date.now() + SPEAKS_WITHIN
        }
        const { lastActivity = 0, trouble } = sessionAt(job, "target") ?? {}
        if (lastActivity >= job.lastActivity && (!job.goesOn || lastActivity > (job.toldAt ?? job.lastActivity) && trouble?.kind !== "stopped")) return
        // Its process and its transcript are noticed one after the other.
        stoppedAt = trouble?.kind === "stopped" && trouble.at > job.lastActivity ? stoppedAt ?? Date.now() : null
        if (job.goesOn && stoppedAt && Date.now() - stoppedAt > STOPPED_FOR) throw new Error(`It is on ${place(job)}, but stopped: ${String(trouble.text).slice(0, 200)}. Write to it there, then look again.`)
        if (Date.now() > end) throw new Error(`It gives no answer on ${place(job)}.`)
    }
}

// Before it goes on here: then the first command of git would run a hook that came with it.
async function askAboutChanged(job) {
    if (job.notice) {
        const { count } = job.notice, text = `${count === 1 ? "Something that programs here run by themselves" : `${count} things that programs here run by themselves`} came back changed or removed`
        const { take } = await ask(job, "notice", { text })
        await saveJob(job, { text: job.words, notice: null, taking: { ...job.notice, take } })
    }
    if (!job.taking) return
    const { take, files } = job.taking, left = take ? await surely(job, () => takeFiles(job.folder, files)) : files
    await saveJob(job, { taking: null, became: whatBecame(job.taking, left) })
}

async function goOnThere(job) {
    await askAboutChanged(job)
    // Before this it had none, or wasn't known yet.
    const moved = job.to === null ? null : await movedAs(job.session)
    if (moved?.state === "leaving" && moved.container !== job.container) await setMoved(job.session, "leaving", { ...moved, container: job.container })
    if (job.step === "arriving") {
        const { ended, goesOn, lastActivity } = job, body = { ended, goesOn, from: job.to === null ? job.machine : null, since: lastActivity }
        const { toldAt } = await surely(job, () => reached(job, "target", "arrive", body))
        await at(job, "confirming", `Is looked for on ${place(job)}`, { toldAt })
    }
    if (job.step === "confirming") {
        await surely(job, () => confirm(job))
        await at(job, "clearing", "Its old records are put aside")
    }
    if (job.step === "clearing") {
        // It is here and has been confirmed, so nothing has to be asked of a container that is gone.
        await surely(job, () => reached(job, "source", "away", { container: job.container }).catch(error => error instanceof Gone ? null : Promise.reject(error)))
        // After this its container can be gone: a service that starts again doesn't ask there any more.
        await at(job, "dropping", job.to === null ? "Its container is removed" : "Is there")
    }
    const load = { session: job.session, to: "here", container: job.container, folder: job.folder, paths: [] }
    const why = job.to === null && await dropped(job, load)
    // What its end also says; a batch of moves gathers it.
    job.rest = `${job.became ?? ""}${why ? ` ${job.machine} keeps its container: ${why}` : ""}`
    await finishJob(job, `${job.name} is ${job.to === null ? "back here" : `on ${job.to} now`}.${job.rest}`)
}

jobKind("move", async job => {
    if (!job.handedOver && job.step !== "returning") {
        const failure = await inTurn(job, () => handOver(job), error => Promise.reject(error)).then(() => null, error => error)
        // Without this in the record the source stays locked: after a restart nobody would know that it runs again.
        if (failure) await saveJob(job, { step: "returning", handedOver: false, needs: null, text: "Goes back", why: failure.message, isOff: failure instanceof CalledOff || job.calledOff === true, calledOff: false })
    }
    if (job.step !== "returning") {
        const isBack = await goOnThere(job).then(() => false, error => error instanceof Back || Promise.reject(error))
        if (!isBack) return
        // As above: this stands in the record before the lock goes.
        await saveJob(job, { step: "returning", handedOver: false, text: "Goes back", isBack: true })
    }
    await goBack(job)
})
