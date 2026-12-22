// A conversation as it grows in its file, whoever writes it: what comes after a given moment, in the form in which
// the extension's view gets messages from a process.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, statSync, watch } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const PROJECTS = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects")
const NEWLINE = 10

export function transcriptOf(session) {
    return readdirSync(PROJECTS)
        .map(folder => join(PROJECTS, folder, `${session}.jsonl`))
        .find(file => existsSync(file))
}

// Null for what isn't part of the conversation shown.
export function toMessage(entry) {
    if (entry.isSidechain) return null
    const { uuid, timestamp, sessionId: session_id } = entry
    const common = { uuid, session_id, timestamp, parent_tool_use_id: null }
    if (entry.type === "assistant") return { type: "assistant", message: entry.message, ...common }
    if (entry.type === "attachment" && entry.attachment.type === "queued_command")
        return { type: "user", message: { role: "user", content: entry.attachment.prompt }, isQueuedCommand: true, ...common }
    if (entry.type !== "user") return null
    const { message, origin, toolUseResult: tool_use_result } = entry
    return { type: "user", message, origin, tool_use_result, isSynthetic: entry.isMeta === true ? true : undefined, ...common }
}

// 0 for a session that has no file yet.
export function sizeOf(session) {
    const file = transcriptOf(session)
    return file ? statSync(file).size : 0
}

// Calls tell(message) for every message after the given position. Answers a function that ends it and
// says how far it has read.
export function follow(session, from, tell) {
    const file = transcriptOf(session)
    let position = from
    let rest = Buffer.alloc(0)
    const read = () => {
        const handle = openSync(file, "r")
        const added = Buffer.alloc(fstatSync(handle).size - position)
        position += readSync(handle, added, 0, added.length, position)
        closeSync(handle)
        const text = Buffer.concat([rest, added])
        const end = text.lastIndexOf(NEWLINE) + 1
        rest = text.subarray(end)
        for (const line of text.subarray(0, end).toString().split("\n").filter(Boolean)) {
            const message = toMessage(JSON.parse(line))
            if (message) tell(message)
        }
    }
    const watcher = watch(file, read)
    read()
    return () => {
        watcher.close()
        return position - rest.length
    }
}
