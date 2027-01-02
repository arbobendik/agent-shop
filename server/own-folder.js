// The second look before anything of a session is listed or deleted: its folder decides which .agent goes, so what the
// service holds must agree with the session's own transcript. This reading is made anew each time and shares nothing with
// the live one, neither its buffer nor what it remembers.
import { constants, open } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { asideFrom } from "./moved.js"
import { parse } from "./tail.js"

// The first folder in an entry that carries this session's id, or null without one; undefined when the file isn't there.
async function folderIn(file, id) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).then(opened => opened, error => error.code === "ENOENT" ? null : Promise.reject(error))
    if (!handle) return undefined
    for await (const line of handle.readLines()) {
        const entry = await parse(line).then(value => value, () => null)
        if (entry?.sessionId === id && entry.cwd && !entry.isSidechain) return entry.cwd
    }
    return null
}

// Why nothing may go by this folder, {reason, gone: there is no transcript}, or null when a transcript of the session says
// the same and every one can be read. projects: the folders in ~/.claude/projects that have files of it. That of a lost session lies aside.
export async function folderDoubt(id, folder, projects) {
    const files = [...projects.map(project => join(CLAUDE_HOME, "projects", project, `${id}.jsonl`)), ...(await asideFrom(id)).map(({ file }) => file)], unread = []
    const read = await Promise.all(files.map(file => folderIn(file, id).catch(({ code, message }) => void unread.push(`${file} can't be read (${code ?? message})`))))
    if (unread.length) return { reason: `${unread[0]}, so the session's folder isn't certain.` }
    const said = read.filter(folder => folder !== undefined)
    if (!said.length) return { gone: true, reason: "The session has no transcript, so its folder isn't certain." }
    return said.includes(folder) ? null : { reason: `agent-shop took ${folder ?? "no folder"} for the session's folder, but its own transcript says ${said.map(folder => folder ?? "none").join(" and ")}.` }
}
