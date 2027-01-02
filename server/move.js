// Moves a session with its folder to another machine, or back. What must always hold: it never runs on both. The source is locked before
// anything is carried, and the target from its first file on. The record says "handed over" before the target is unlocked. Before that
// a failure unlocks the source, and the record says so first; after it nothing goes back by itself.
import { setTimeout as wait } from "node:timers/promises"
import { carry, endCarry } from "./carry.js"
import { finishJob, jobKind, mayGoOn, saveJob, stopIfCalledOff, stoppers } from "./jobs.js"
import { ask } from "./job-steps.js"
import { aside, inTurn, mayBegin } from "./line.js"
import { askSide, Away, loadOf, sessionAt } from "./move-sides.js"
import { clearMoved, movedAs, putAside, setMoved } from "./moved.js"
import { quoted } from "./quoted.js"
import { onChange, sessionOfId } from "./sessions.js"
import { CalledOff, held } from "./waiting.js"

const PAUSES = { first: 1000, longest: 30_000 }
const SAID_EVERY = 1000
const ASKED_AGAIN = 1000
const LOOK_EVERY = 500
const SPEAKS_WITHIN = 15 * 60_000
const STOPPED_FOR = 5000

const at = (job, step, text, more) => saveJob(job, { step, text, words: text, needs: null, ...more })
const place = job => job.to ?? "this computer"

// Asks a side until it can be reached; the connection can be lost at any moment.
async function reached(job, side, step, body) {
    for (let pause = PAUSES.first; ; pause = Math.min(2 * pause, PAUSES.longest)) {
        const { answer, error } = await askSide(job, side, step, body).then(answer => ({ answer }), error => ({ error }))
        if (!error) return answer
        if (!(error instanceof Away)) throw error
        await saveJob(job, { text: `Waits until ${job.machine} can be reached again` })
        await wait(pause)
        stopIfCalledOff(job)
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
    for (let busy = null; ;) {
        const text = busy && busy !== "it" ? `Waits for the end of the turn of ${quoted(String(busy).slice(0, 100))}, which it started` : "Waits for the end of its turn"
        if (!["leaving", "carrying"].includes(job.step)) {
            await at(job, "waiting", text)
            // The others go on meanwhile: it can take long.
            await aside(job, async () => {
                if (busy) await held(job, {}, resolve => {
                    const timer = setTimeout(resolve, ASKED_AGAIN)
                    return () => clearTimeout(timer)
                })
                await endOfTurn(job)
            })
            await at(job, "waiting", text)
            stopIfCalledOff(job)
            mayGoOn()
            await at(job, "leaving", "Is being ended", { isLocked: true })
        }
        const left = await reached(job, "source", "leave", { machine: job.to, container: job.container, seen: job.seen })
        if (!left.isBusy && !left.unseen) return left
        busy = left.isBusy ?? null
        job.step = "waiting"
        if (left.unseen) await saveJob(job, { seen: await ask(job, "processes", { processes: left.unseen, text: "Other processes would end with it than you have seen" }) })
    }
}

async function handOver(job) {
    if (job.step === "queued") mayBegin(job)
    const left = await takeLeave(job), load = await loadOf(job, left)
    if (job.to === null && job.hereWas === undefined) {
        const { state = null, folder = null } = await movedAs(job.session) ?? {}
        await saveJob(job, { hereWas: state })
        await setMoved(job.session, "arriving", { machine: job.machine, container: job.container, folder: folder ?? left.folder })
    }
    await endCarry(job.carrier)
    await at(job, "carrying", "Its files are being carried", { ended: left.moved.ended, lastActivity: left.lastActivity, folder: left.folder })
    stopIfCalledOff(job)
    let saidAt = 0
    const { done, error } = await carry(job.machine, job.to === null ? "fetch" : "send", load, {
        async onStart({ pid, start, stop }) {
            stoppers.set(job.id, stop)
            await saveJob(job, { carrier: { pid, start } })
            if (job.calledOff) stop()
        },
        async onLine({ text, bytes, of, container }) {
            if (typeof container === "string") job.container = container
            if (Date.now() - saidAt < SAID_EVERY || job.calledOff) return
            saidAt = Date.now()
            await saveJob(job, { text: typeof text === "string" ? text.slice(0, 200) : job.text, bytes: Number(bytes) || 0, of: Number(of) || 0 })
        },
    }).then(done => ({ done }), error => ({ error }))
    stoppers.delete(job.id)
    if (error) throw error
    // The point of no return. He can have called it off in this moment, and then it was too late.
    await at(job, "arriving", `Arrives on ${place(job)}`, { handedOver: true, calledOff: false, container: done.container ?? job.container, carrier: null })
}

// Nobody has it but the source, so it goes on there.
async function goBack(job) {
    if (job.isLocked) await reached(job, "source", "stay")
    if (job.hereWas !== undefined) {
        // An interrupted program can have left its conversation here: then it stays locked, and out of sight.
        const isLeft = Boolean(sessionOfId(job.session))
        if (isLeft) await putAside(job.session)
        if (job.hereWas || isLeft) await setMoved(job.session, "away", { machine: job.machine, container: job.container, folder: job.folder })
        else await clearMoved(job.session)
    }
    const isSent = job.to !== null && job.container, load = { session: job.session, to: "there", container: job.container, folder: job.folder, paths: [] }
    const rest = isSent ? await carry(job.machine, "drop", load).then(() => "", ({ message }) => ` What was there already stays: ${message}`) : ""
    const stays = `${job.name} stays ${job.to === null ? `on ${job.machine}` : "here"}.${rest}`
    if (job.isOff) return finishJob(job, `Called off. ${stays}`, "off")
    throw new Error(`${job.why} ${stays}`)
}

// Whatever goes wrong now, he decides when it is tried again; both sides stay as they are until then.
async function surely(job, work) {
    for (;;) {
        const { answer, error } = await work().then(answer => ({ answer }), error => ({ error }))
        if (!error) return answer
        await ask(job, "again", { text: error.message })
        await saveJob(job, { text: job.words })
    }
}

// It is there as it left, and if it was to go on, it has answered.
async function confirm(job) {
    for (let end = Date.now() + SPEAKS_WITHIN, stoppedAt = null; ; await wait(LOOK_EVERY)) {
        const { lastActivity = 0, trouble } = sessionAt(job, "target") ?? {}
        if (lastActivity >= job.lastActivity && (!job.goesOn || lastActivity > (job.toldAt ?? job.lastActivity) && trouble?.kind !== "stopped")) return
        // Its process and its transcript are noticed one after the other.
        stoppedAt = trouble?.kind === "stopped" && trouble.at > job.lastActivity ? stoppedAt ?? Date.now() : null
        if (job.goesOn && stoppedAt && Date.now() - stoppedAt > STOPPED_FOR) throw new Error(`It is on ${place(job)}, but stopped: ${String(trouble.text).slice(0, 200)}. Write to it there, then look again.`)
        if (Date.now() > end) throw new Error(`It gives no answer on ${place(job)}.`)
    }
}

async function goOnThere(job) {
    if (job.step === "arriving") {
        const { ended, goesOn, lastActivity } = job, body = { ended, goesOn, from: job.to === null ? job.machine : null, since: lastActivity }
        const { toldAt } = await surely(job, () => reached(job, "target", "arrive", body))
        await at(job, "confirming", `Is looked for on ${place(job)}`, { toldAt })
    }
    if (job.step === "confirming") {
        await surely(job, () => confirm(job))
        await at(job, "clearing", "Its old records are put aside")
    }
    await surely(job, () => reached(job, "source", "away", { container: job.container }))
    const load = { session: job.session, to: "here", container: job.container, folder: job.folder, paths: [] }
    const rest = job.to === null ? await carry(job.machine, "drop", load).then(() => "", ({ message }) => ` ${job.machine} keeps its container: ${message}`) : ""
    await finishJob(job, `${job.name} is ${job.to === null ? "back here" : `on ${job.to} now`}.${rest}`)
}

jobKind("move", async job => {
    if (!job.handedOver && job.step !== "returning") {
        const failure = await inTurn(job, () => handOver(job), error => Promise.reject(error)).then(() => null, error => error)
        // Without this in the record the source stays locked: after a restart nobody would know that it runs again.
        if (failure) await saveJob(job, { step: "returning", handedOver: false, needs: null, text: "Goes back", why: failure.message, isOff: failure instanceof CalledOff || job.calledOff === true, calledOff: false })
    }
    await (job.step === "returning" ? goBack(job) : goOnThere(job))
})
