// What he sees before a click for several sessions at once: the list of each, in the order in which they will go.
import { sourceOf } from "./copy.js"
import { isAbove } from "./hierarchy.js"
import { jobOf } from "./jobs.js"
import { Refusal, sendJson } from "./requests.js"
import { managerOf, sessionOfId } from "./sessions.js"
import { listDoubt, wipeList } from "./wipe-list.js"
import { rememberList } from "./woken.js"

const MOST = 200
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const DONE = { wipe: "deleted", copy: "copied", swap: "swapped", move: "moved" }

// People before their manager, and whoever works inside of another one's .agent before that one, so that the folder goes with the last
// that needs it. Where both can't be, the first counts.
function inOrder(sessions) {
    const left = [...sessions], order = []
    const isBelow = (one, other) => one !== other && isAbove(other.id, one.id, managerOf), isInside = (one, other) => one !== other && `${one.folder}/`.startsWith(`${other.folder}/.agent/`)
    while (left.length) {
        const free = left.filter(one => !left.some(other => isBelow(other, one))), next = free.find(one => !left.some(other => isInside(other, one))) ?? free[0] ?? left[0]
        order.push(...left.splice(left.indexOf(next), 1))
    }
    return order
}

// kinds: those that the request is for; the lists of a move come one by one, see move-requests.js.
export function checkedIds(kind, ids, kinds = ["wipe", "copy", "swap"]) {
    if (!kinds.includes(kind)) throw new Refusal(400, "This can't be done with several.")
    if (!Array.isArray(ids) || !ids.length || ids.length > MOST || !ids.every(id => typeof id === "string" && SESSION.test(id))) throw new Refusal(400, `Between 1 and ${MOST} sessions are needed, each by its id.`)
    if (new Set(ids).size < ids.length) throw new Refusal(400, "One session is named twice.")
    return ids
}

// What a session's list takes for granted of the others, by its place in the order; see neighbours.js. successors: of a swap that has begun.
export const amongOf = (kind, ids, place, successors = []) => ({
    gone: ids.slice(0, place), ...kind === "swap" ? { isSwap: true, later: [...ids, ...successors].filter((id, index) => index % ids.length !== place) } : { later: ids.slice(place + 1) },
})

// Why it can't be done with this one, or null.
async function whyNot(kind, id) {
    const session = sessionOfId(id), job = jobOf(id)
    if (!session) return "This session isn't known."
    if (job) return `A ${job.kind} of this session is running already.`
    const source = await Promise.resolve(id).then(kind === "swap" ? sourceOf : () => {}).then(() => null, ({ message }) => message)
    return source ?? listDoubt(id, session.folder)
}

// The list of each, in the order in which they will go and as it will be when its turn comes; or {id, name, error}.
export async function sendLists(request, response, match, { kind, ids }) {
    if (kind === "copy") throw new Refusal(400, "A copy deletes nothing, so there is no list.")
    const all = await Promise.all(checkedIds(kind, ids).map(async id => {
        const session = sessionOfId(id)
        return { id, name: session?.name ?? id.slice(0, 8), folder: session?.folder, error: await whyNot(kind, id) }
    }))
    const order = inOrder(all.filter(({ error }) => !error)), selected = order.map(({ id }) => id), lists = []
    for (const [index, { id, name }] of order.entries()) {
        const list = await wipeList(id, null, amongOf(kind, selected, index)).then(list => list, ({ message }) => ({ error: message }))
        lists.push(list?.digest ? { ...rememberList(list), state: sessionOfId(id)?.state ?? "ended" } : { id, name, error: list?.error ?? "This session isn't known." })
    }
    sendJson(response, 200, { sessions: [...lists, ...all.filter(({ error }) => error).map(({ id, name, error }) => ({ id, name, error }))] })
}
