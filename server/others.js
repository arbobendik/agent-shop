// Which processes belong to other living sessions: whatever ends a session must leave them alone.
import { readlink } from "node:fs/promises"
import { childrenOf, claudeProcesses, parentsOfAll } from "./processes.js"
import { readHolders } from "./registry.js"
import { Refusal } from "./requests.js"

// Every living session but this one, {pid, id, name, folder}: also one that has just been started and isn't in the registry yet, without
// a name. isApart(pid): whether a process belongs to one of them. That is the session, all below it, and what started it, because that
// often passes a signal on. Nothing above `top` counts: a session can itself run below another one.
export async function othersThan(id, top = null) {
    const holders = await readHolders(), known = new Set(holders.map(({ pid }) => pid)), starting = (await claudeProcesses()).filter(({ pid }) => !known.has(pid))
    const others = [...holders, ...starting.map(({ pid, session }) => ({ pid, id: session, name: null, folder: null }))].filter(other => other.id !== id), parents = await parentsOfAll()
    const lineOf = pid => {
        const line = []
        for (let at = pid; at > 1 && at !== top; at = parents.get(at)) line.push(at)
        return line
    }
    const pids = new Set(others.map(({ pid }) => pid)), starters = new Set(others.flatMap(({ pid }) => lineOf(pid)))
    return { others, isApart: pid => starters.has(pid) || lineOf(pid).some(at => pids.has(at)) }
}

// Refuses while another living session works in this folder or in one inside: what comes home takes the place of the whole folder, and that
// one would go on in a deleted one. Around it nothing happens to anybody.
export async function mustBeFree(folder, id) {
    const isIn = path => path === folder || path?.startsWith(`${folder}/`), { others } = await othersThan(id)
    for (const { pid, name, folder: begunIn } of others) {
        const now = await readlink(`/proc/${pid}/cwd`).then(path => path, () => null)
        if (isIn(now) || isIn(begunIn)) throw new Refusal(409, `${name ?? `Process ${pid} of Claude Code`} works in this folder now, and what comes home takes the folder's place. End or move that session first.`)
    }
}

// The signal that ends the process of this session and no other one. Asked to end, Claude Code ends its background commands first, and
// another session can run in one; so it isn't asked then.
export async function endSignal(id, pid) {
    const children = await childrenOf(pid), { others } = await othersThan(id, pid)
    return others.some(({ pid }) => children.includes(pid)) ? "SIGKILL" : "SIGTERM"
}
