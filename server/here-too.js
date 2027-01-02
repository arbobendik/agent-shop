// What lies here of a session that was moved to another machine. Its own agent-shop lists and deletes what is there. The rest stands in the
// same popup, marked with `here`, and goes only when this service sees for itself that the session is gone there. What the popup didn't
// show stays.
import { createHash } from "node:crypto"
import { containerAt, ownerOf } from "./containers.js"
import { isLastIn } from "./drops.js"
import { lockFileOf, movedAs } from "./moved.js"
import { managerAs } from "./notices.js"
import { folderDoubt } from "./own-folder.js"
import { Refusal } from "./requests.js"
import { managerOf } from "./sessions.js"
import { wipe } from "./wipe.js"
import { belongings, projectsOf } from "./wipe-list.js"

const MOST = 1000
const shown = new Map() // session and digest of a list that the page got: the digest that its container gave it
const ONE = /^\/api\/sessions\/([0-9a-f-]{36})\/(wipe|swap)$/
const SEVERAL = "/api/batches"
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

// What he agrees to is both sides, what goes as well as what stays, and whether the container goes, too: so the page gets a digest over all of
// that, and the other side its own one back.
const digestOf = (theirs, { delete: goes, keep } = { delete: [], keep: [] }, isLast) => createHash("sha256").update(JSON.stringify([theirs, isLast, goes.map(({ path, kind }) => [path, kind]).sort(), keep.map(({ path, reason }) => [path, reason]).sort()])).digest("hex")
// The names of the other sessions in its container.
const goOnIn = (container, ids) => [...container.sessions.values()].filter(({ id }) => !ids.includes(id) && ownerOf(id) === container).map(({ name }) => name)
const amongOf = (ids, index) => ({ gone: ids.slice(0, index), later: ids.slice(index + 1) })

// answer: the list of one session or of several, as its container has given it. Nothing in there may look as if it lay here, and who is its
// manager and who else is in its container is known here.
export async function withHere(container, answer) {
    const all = Array.isArray(answer.sessions) ? answer.sessions : [answer], lists = [], isList = one => Array.isArray(one?.delete)
    const ids = all.filter(one => isList(one) && ownerOf(one.id) === container).map(({ id }) => id)
    const named = (entries, here) => entries.map(entry => ({ ...entry, here })), both = (theirs, here) => Array.isArray(theirs) ? [...named(theirs), ...named(here ?? [], true)] : theirs
    for (const one of all) {
        const isIts = isList(one) && ids.includes(one.id), here = isIts ? await lyingHere(one.id, amongOf(ids, ids.indexOf(one.id))) : null
        const whole = isList(one) ? { ...one, delete: both(one.delete, here?.delete), keep: both(one.keep, here?.keep), ...isIts && { manager: managerAs(managerOf(one.id)), goOn: goOnIn(container, ids) } } : one
        // With the last of several that he deletes.
        const isLast = isIts && one.id === ids.at(-1) && isLastIn(container, ids)
        if (isLast) whole.isLast = true
        if (here || isLast) {
            whole.digest = digestOf(one.digest, here ?? undefined, isLast)
            shown.set(`${one.id} ${whole.digest}`, one.digest)
        }
        if (shown.size > MOST) shown.delete(shown.keys().next().value)
        lists.push(whole)
    }
    return Array.isArray(answer.sessions) ? { ...answer, sessions: lists } : lists[0]
}

// What he has agreed to by a click: {body: as the other side gets it, here: a session's {agreed, kept: paths, isLast}}. Refuses when something lies
// here by now that wasn't in the list that he has seen, or the other way round.
export async function agreedTo(container, path, body) {
    const [, one, kind = body?.kind] = path.match(ONE) ?? [], isSeveral = path === SEVERAL && ["wipe", "swap"].includes(kind), here = new Map()
    if (!one && !isSeveral) return { body, here }
    const sessions = (one ? [{ ...body, id: one }] : body.sessions).filter(({ id }) => ownerOf(id) === container), ids = sessions.map(({ id }) => id), theirs = new Map()
    for (const [index, { id, digest }] of sessions.entries()) {
        const now = await lyingHere(id, amongOf(ids, index)), its = shown.get(`${id} ${digest}`), isLast = id === ids.at(-1) && isLastIn(container, ids)
        if (!now && !isLast && !its) continue
        if (!its || digestOf(its, now ?? undefined, isLast) !== digest) throw new Refusal(409, `What goes with ${container.sessions.get(id)?.name ?? id} isn't what the list said that you have seen. Look at it again.`)
        theirs.set(id, its)
        // After a swap somebody goes on in its folder.
        here.set(id, { agreed: (now?.delete ?? []).filter(entry => kind === "wipe" || !isAgent(entry)).map(({ path }) => path), kept: (now?.keep ?? []).map(({ path }) => path), isLast: isLast && kind === "wipe" })
    }
    const withTheirs = (said, id) => theirs.has(id) ? { ...said, digest: theirs.get(id) } : said
    return { body: one ? withTheirs(body, one) : { ...body, sessions: body.sessions.map(said => withTheirs(said, said.id)) }, here }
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
