// A session whose container on another machine is gone before it came home. What it was when it left still lies here, so its box stands on
// the page as one of this computer, and the owner can bring this copy back. Nothing else ever does that.
import { carry } from "./carry.js"
import { isGone, onLook } from "./containers.js"
import { jobOf } from "./jobs.js"
import { inOrder } from "./move-steps.js"
import { BACK } from "./move.js"
import { bringBack, clearMoved, leftCopyOf, movedAs, oldCopyOf } from "./moved.js"
import { answerInTime } from "./outcomes.js"
import { attempt, inTurn } from "./queue.js"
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
    // Its container is there after all.
    if (lockOf(id)) record(id).transcript = null
    setLost(id, null)
    publishAll()
}
let looking = Promise.resolve()
onLook(() => looking = looking.then(async () => {
    for (const id of new Set([...lockedIds(), ...shown])) await attempt(`The copy of ${id}`, () => look(id))
}))

// Refuses unless nobody else can have it. That a container isn't listed doesn't say that it is gone: its agent-shop may only not answer,
// while the session runs. So the program that carries has to say so.
async function mustBeGone(id) {
    const gone = isGone(id), moved = await movedAs(id), job = jobOf(id)
    if (job && !job.canGoBack) throw new Refusal(409, `A ${job.kind} of this session is running.`)
    if (gone === null) throw new Refusal(502, `${moved.machine} can't be reached now, so nobody knows whether the session runs there.`)
    if (!gone || moved?.state !== (job ? "leaving" : "away")) throw new Refusal(409, "The container of this session isn't gone, or nobody can be sure of it yet. Look again in a minute.")
    const { machine, container, folder } = moved, unknown = why => `Nobody can say whether the container ${container} on ${machine} still exists, so the session stays locked. ${why}`
    const said = await carry(machine, "check", { session: id, to: "here", container, folder, paths: [] }).catch(({ message }) => Promise.reject(new Refusal(502, unknown(message))))
    if (said.gone !== true) throw new Refusal(409, `The container ${container} still exists on ${machine}, although it isn't listed. The session may run in it, so it stays locked here.`)
    // The answer took its time.
    if (isGone(id) !== true) throw new Refusal(409, unknown("Something has changed there meanwhile."))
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
