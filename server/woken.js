// Between the list he saw and a session's turn a message of our own can wake it: to a manager about its people, or a step of a swap.
// That gives it a process and more records, and is no reason to ask him. Whatever else has changed is.
const MOST = 1000

const wakings = new Map() // session: [{pid, start, at}], the processes that our own messages started
export const noteWaking = (id, { pid, start }) => wakings.set(id, [...wakings.get(id) ?? [], { pid, start, at: Date.now() }])

const shown = new Map() // session and digest: what the list said
export function rememberList(list) {
    const { id, digest, process, delete: goes, keep, formerSessions } = list
    shown.set(`${id} ${digest}`, {
        at: Date.now(), process: process && { pid: process.pid, start: process.start }, goes: goes.map(({ path }) => path), former: formerSessions.map(({ id }) => id), kept: keep.map(reasonOf),
    })
    if (shown.size > MOST) shown.delete(shown.keys().next().value)
    return list
}
export const shownList = (id, digest) => shown.get(`${id} ${digest}`)
const reasonOf = ({ path, reason, isLater }) => `${path} ${isLater ? "later" : reason}`

// seen: what shownList said at his click; list: what would be deleted now.
export function isOnlyWoken(id, seen, list) {
    const ours = wakings.get(id) ?? [], isOne = (a, b) => a?.pid === b?.pid && a?.start === b?.start
    if (!seen || !ours.some(({ at }) => at >= seen.at)) return false
    const isOurs = process => !process || ours.some(one => isOne(one, process))
    return (isOne(seen.process, list.process) || isOurs(seen.process) && isOurs(list.process))
        && list.delete.every(({ path, kind }) => kind !== "agent" || seen.goes.includes(path))
        && list.keep.every(entry => seen.kept.includes(reasonOf(entry)))
        && list.formerSessions.every(({ id }) => seen.former.includes(id))
}
