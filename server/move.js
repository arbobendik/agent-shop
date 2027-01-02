// Moves a session with its folder to another machine, or back. What must always hold: it never runs on both. The source is locked before
// anything is carried, and the target from its first file on. The record says "handed over" before the target is unlocked. Before that
// a failure unlocks the source, and the record says so first; after it nothing goes back by itself.
import { setTimeout as wait } from "node:timers/promises"
import { mayGoOn, saveJob, stopIfCalledOff } from "./jobs.js"
import { ask } from "./job-steps.js"
import { aside } from "./line.js"
import { askSide, Away, sessionAt } from "./move-sides.js"
import { quoted } from "./quoted.js"
import { onChange } from "./sessions.js"
import { held } from "./waiting.js"

const PAUSES = { first: 1000, longest: 30_000 }
const ASKED_AGAIN = 1000
const LOOK_EVERY = 500

const at = (job, step, text, more) => saveJob(job, { step, text, words: text, needs: null, ...more })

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
