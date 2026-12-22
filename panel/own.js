// How a session was run last: the model, effort and permission mode of its last turn, whatever his defaults are by now. What he
// has chosen in its chat since then counts instead; Claude Code itself keeps such a choice only while the process runs.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { SHOP_HOME } from "../server/config.js"
import { inTurn } from "../server/queue.js"
import { newTranscript, readOn } from "../server/transcript.js"
import { transcriptOf } from "./follow.js"
import { Memory } from "./memory.js"

const CHOICES = join(SHOP_HOME, "panel", "chosen")
const VERSION = /claude-code-(\d+(?:\.\d+)+)/
const LARGE = "[1m]"

const isNewer = (one, other) => one.localeCompare(other, "en", { numeric: true }) > 0
export const versionIn = path => path.match(VERSION)?.[1] ?? null

const choicesOf = session => new Memory(join(CHOICES, `${session}.json`))

// name: "model", "effort" or "mode".
export function keepChoice(session, name, value) {
    mkdirSync(CHOICES, { recursive: true, mode: 0o700 })
    return choicesOf(session).update(name, { value, at: Date.now() })
}

// {model, effort, mode}, each null where nothing is known, or null without a turn. version: of the
// extension's program that will run it; the one the service starts itself is new.
export async function ownOf(session, version) {
    const file = transcriptOf(session)
    if (!file) return null
    const transcript = newTranscript(file)
    await inTurn(() => readOn(transcript, () => {}))
    const { asked, effort, mode, answeredAt, modeAt } = transcript
    if (!asked) return null
    const chosen = choicesOf(session)
    const last = (name, value, since) => {
        const choice = chosen.get(name)
        return choice?.at > since ? choice.value : value
    }
    // Newer programs give every model its large context under the plain name; an older one only when the name asks for it.
    const isLarge =
        version && transcript.version && isNewer(transcript.version, version) && /^claude-/.test(asked) && !asked.endsWith(LARGE)
    return {
        model: last("model", isLarge ? asked + LARGE : asked, answeredAt),
        effort: last("effort", effort, answeredAt),
        mode: last("mode", mode, modeAt),
    }
}
