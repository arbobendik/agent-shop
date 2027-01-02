// A session whose container on another machine is gone before it came home. What it was when it left still lies here, so its box stands on
// the page as one of this computer, and the owner can bring this copy back or delete it (wipe.js). Nothing else ever does that.
import { isGone, onLook } from "./containers.js"
import { proveGone } from "./gone.js"
import { jobOf } from "./jobs.js"
import { BACK } from "./move.js"
import { bringBack, clearMoved, leftCopyOf, oldCopyOf } from "./moved.js"
import { answerInTime } from "./outcomes.js"
import { attempt, inOrder, inTurn } from "./queue.js"
import { Refusal } from "./requests.js"
import { lockedIds, lockOf, publishAll, record, sessionOfId, setLost } from "./sessions.js"
import { giveAnswer } from "./waiting.js"
import { readTranscript } from "./watch.js"

const shown = new Set()

// The copy is read from where it lies: in ~/.claude/projects any program could go on with it.
async function look(id) {
    const { state, machine, since } = lockOf(id) ?? {}, gone = state === "away" && isGone(id)
    // While its machine is away nobody knows more than before.
    if (shown.has(id) ? gone !== false : gone) {
        const file = await oldCopyOf(id)
        if (!file) return
        if (!shown.has(id)) await inTurn(() => readTranscript(id, file))
        shown.add(id)
        return setLost(id, { machine, since, canAsk: gone === true })
    }
    if (!shown.delete(id)) return
    // Its container is there after all, or the copy was deleted.
    if (lockOf(id) || !await oldCopyOf(id)) record(id).transcript = null
    setLost(id, null)
    publishAll()
}
let looking = Promise.resolve()
onLook(() => looking = looking.then(async () => {
    for (const id of new Set([...lockedIds(), ...shown])) await attempt(`The copy of ${id}`, () => look(id))
}))

async function mustBeGone(id) {
    const job = jobOf(id)
    if (job && !job.canGoBack) throw new Refusal(409, `A ${job.kind} of this session is running.`)
    const moved = await proveGone(id, job ? "leaving" : "away")
    // He can have clicked on X while the machine was asked.
    if (jobOf(id) !== job) throw new Refusal(409, "Something else has begun with this session meanwhile.")
    return moved
}

// {id, name, machine, folder, at: the time of its last entry here, since: when it left, newer: a later conversation that a way home left
// here when it failed, or null}.
async function oldCopy(id) {
    const { state, machine, folder, since = null } = await mustBeGone(id), session = sessionOfId(id)
    if (!session || state === "away" && !session.lost) throw new Refusal(409, "No copy of this session lies here.")
    return { id, name: session.name, machine, folder, at: session.lastActivity, since, newer: await leftCopyOf(id) }
}
export const sendOldCopy = (request, response, [, id]) => answerInTime(response, () => oldCopy(id))

// at: of the copy that he saw. Locked until all of it lies in its place; after an interruption he can ask for it again.
const back = inOrder(async (id, { at }) => {
    const copy = await oldCopy(id)
    if (copy.at !== at) throw new Refusal(409, "This isn't the copy that you have seen.")
    // It vanished before the session was confirmed there: the move that asks about it goes back itself.
    const job = jobOf(id)
    if (job) return giveAnswer(job.id, "again", BACK).then(() => ({}))
    await bringBack(id)
    await inTurn(async () => readTranscript(id, await oldCopyOf(id)))
    await clearMoved(id)
    return {}
})
export const bringItBack = (request, response, [, id], body) => answerInTime(response, () => back(id, body))
