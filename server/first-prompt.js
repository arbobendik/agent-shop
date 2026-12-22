import { broughtText } from "./messages.js"
import { inTurn } from "./queue.js"
import { eachLine, openFile, parse } from "./tail.js"

const FIRST_LOOK = 1 << 20
const LONGEST_LOOK = 64 << 20

// The goal prompt the session was started with, as it was typed.
export async function firstPrompt(file) {
    const handle = await openFile(file), { size } = await handle.stat()
    let found = null
    const failure = await (async () => {
        for (let end = Math.min(size, FIRST_LOOK); !found; end = Math.min(size, 4 * end)) {
            await inTurn(() => eachLine(handle, 0, end, async line => {
                const entry = found ? null : await parse(line).then(value => value, () => null)
                const typed = entry?.type === "user" && !entry.isMeta && !entry.isSidechain && !entry.message.content.some?.(({ type }) => type === "tool_result")
                if (typed && !/^<local-command/.test(broughtText(entry))) found ??= broughtText(entry) || null
            }))
            if (end === size || end > LONGEST_LOOK) break
        }
    })().then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    if (!found) throw new Error("The session's original goal prompt can't be found in its transcript.")
    return found
}
