// What lies here of a session that was moved to another machine. Its own agent-shop lists and deletes what is there. The rest stands in the
// same popup, marked with `here`, and goes only when this service sees for itself that the session is gone there. What the popup didn't
// show stays.
import { containerAt, ownerOf } from "./containers.js"
import { lockFileOf, movedAs } from "./moved.js"
import { managerAs } from "./notices.js"
import { folderDoubt } from "./own-folder.js"
import { Refusal } from "./requests.js"
import { managerOf } from "./sessions.js"
import { wipe } from "./wipe.js"
import { belongings, projectsOf } from "./wipe-list.js"

const MOST = 1000
const shown = new Map() // session and digest of the list from there: {delete, keep} of here that stood beside it
const isAgent = ({ kind }) => kind === "agent"

// {delete, keep} as in a list, or null for one that was never moved there. among: see neighbours.js.
async function lyingHere(id, among = {}) {
    const moved = await movedAs(id)
    if (moved?.state !== "away") return null
    const keep = [], projects = await projectsOf(id, keep), doubt = await folderDoubt(id, moved.folder, projects)
    if (doubt && !doubt.gone) return { delete: [], keep: [{ path: lockFileOf(id), reason: doubt.reason }] }
    const all = await belongings({ id, folder: doubt ? null : moved.folder, projects, among }), [other] = all.ended
    // He isn't asked about the one here, too, so it stays as soon as anybody else has used it.
    const stays = other ? all.found.filter(isAgent).map(({ path }) => ({ path, reason: `${other.name} worked in this folder, too.` })) : []
    return { delete: all.found.filter(entry => !stays.length || !isAgent(entry)), keep: [...keep, ...all.keep, ...stays] }
}

// answer: the list of one session or of several, as its container has given it. Nothing in there may look as if it lay here, and who is its
// manager is known here.
export async function withHere(container, answer) {
    const all = Array.isArray(answer.sessions) ? answer.sessions : [answer], isIts = id => ownerOf(id) === container, lists = []
    const named = (entries, here) => entries.map(entry => ({ ...entry, here })), both = (theirs, here) => Array.isArray(theirs) ? [...named(theirs), ...named(here ?? [], true)] : theirs
    for (const [index, one] of all.entries()) {
        const ids = part => part.map(one => one?.id).filter(isIts), list = Array.isArray(one?.delete)
        const here = list && isIts(one.id) ? await lyingHere(one.id, { gone: ids(all.slice(0, index)), later: ids(all.slice(index + 1)) }) : null
        if (here) shown.set(`${one.id} ${one.digest}`, here)
        if (shown.size > MOST) shown.delete(shown.keys().next().value)
        lists.push(list ? { ...one, delete: both(one.delete, here?.delete), keep: both(one.keep, here?.keep), ...isIts(one.id) && { manager: managerAs(managerOf(one.id)) } } : one)
    }
    return Array.isArray(answer.sessions) ? { ...answer, sessions: lists } : lists[0]
}

// What he has agreed to by a click, {agreed, kept: paths}, or null when nothing of it lies here. After a swap somebody goes on in its folder.
export async function agreedHere(id, digest, kind) {
    const list = shown.get(`${id} ${digest}`)
    if (!list && (await lyingHere(id))?.delete.length) throw new Refusal(409, "What lies here of this session wasn't in the list that you have seen. Look at it again.")
    const goes = list?.delete.filter(entry => kind === "wipe" || !isAgent(entry)) ?? []
    return goes.length ? { agreed: goes.map(({ path }) => path), kept: list.keep.map(({ path }) => path) } : null
}

// After its end there. Answers what else stayed, as wipe does.
export async function deleteHere({ session: id, name, machine, container, here }) {
    const moved = await movedAs(id)
    if (!here || moved?.state !== "away") return []
    const proof = async () => {
        if (containerAt(machine, container)?.everyone.has(id) !== false) throw new Error(`Nobody can see now whether it is gone on ${machine}.`)
    }
    await proof()
    return wipe({ id, name, folder: moved.folder, process: null, projects: await projectsOf(id, []), ...here, proof })
}
