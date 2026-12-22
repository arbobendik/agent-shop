// ~/.claude/history.jsonl: every prompt typed in any session.
import { constants, open } from "node:fs/promises"
import { join } from "node:path"
import { CLAUDE_HOME } from "./config.js"
import { inTurn } from "./queue.js"
import { eachLine, parse } from "./tail.js"

export const HISTORY = join(CLAUDE_HOME, "history.jsonl")

const ifThere = promise => promise.then(value => value, error => error.code === "ENOENT" ? null : Promise.reject(error))

// [{at, length, pasted: names in paste-cache}] of a session, and the pasted texts that others name, too.
export async function historyOf(id, file = HISTORY) {
    const handle = await ifThere(open(file, constants.O_RDONLY | constants.O_NOFOLLOW))
    if (!handle) return { lines: [], shared: new Set() }
    const lines = [], shared = new Set()
    const failure = await inTurn(async () => eachLine(handle, 0, (await handle.stat()).size, async (line, at) => {
        const entry = await parse(line).then(value => value, () => null)
        const pasted = Object.values(entry?.pastedContents ?? {}).map(({ contentHash }) => contentHash).filter(Boolean)
        if (entry?.sessionId === id) lines.push({ at, length: Buffer.byteLength(line), pasted })
        else pasted.forEach(name => shared.add(name))
    })).then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    return { lines, shared }
}
