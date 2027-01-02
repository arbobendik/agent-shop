// How a session is woken: with the model, effort and permission mode of its last turn, whatever his defaults are by now. What he
// has chosen in its chat since then counts instead; Claude Code itself keeps such a choice only while the process runs.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { SHOP_HOME } from "../server/config.js"
import { lastTurn } from "../server/last-turn.js"
import { ASKS, isMode, MODES } from "../server/modes.js"
import { notedOf } from "../server/noted.js"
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

// The newest of both. Where nobody can say which that is, the one that allows less.
function modeOf(said, choice) {
    const value = said && isMode(said.value) ? said.value : ASKS
    if (!isMode(choice?.value)) return value
    const since = said ? (said.at ?? said.before ?? Infinity) : 0
    if (choice.at > since) return choice.value
    return said.at ? value : MODES[Math.min(MODES.indexOf(value), MODES.indexOf(choice.value))]
}

// Of one that came home from another machine what was noted when it left, unless it has had a turn here since.
async function lastTurnHere(file, noted) {
    if (!noted) return lastTurn(file)
    const { mode, answer } = await lastTurn(file, noted.until), { at, model, effort } = noted
    return { mode: mode ?? { value: noted.mode, at, before: null }, answer: answer ?? (model ? { model, effort, version: null, at } : (await lastTurn(file)).answer) }
}

// {model, effort, mode}: model and effort are null without an answer in the transcript, the mode is always one that programs
// know. version: of the extension's program that will run it; the one the service starts itself is new.
export async function ownOf(session, version) {
    const file = transcriptOf(session)
    const { mode, answer } = file ? await lastTurnHere(file, await notedOf(session)) : { mode: null, answer: null }
    const chosen = choicesOf(session)
    const last = (name, value) => {
        const choice = chosen.get(name)
        return choice?.at > answer.at ? choice.value : value
    }
    const own = { model: null, effort: null, mode: modeOf(mode, chosen.get("mode")) }
    if (!answer) return own
    // Newer programs give every model its large context under the plain name; an older one only when the name asks for it.
    const { model } = answer
    const isLarge = version && answer.version && isNewer(answer.version, version) && /^claude-/.test(model) && !model.endsWith(LARGE)
    return { ...own, model: last("model", isLarge ? model + LARGE : model), effort: last("effort", answer.effort) }
}
