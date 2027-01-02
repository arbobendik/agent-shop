// What the service knows of a session from its transcript: the end of the file, then only what is appended.
import { basename } from "node:path"
import { readFacts } from "./facts.js"
import { lastSentence, pictureIn } from "./seen.js"
import { eachLine, findStart, openFile, parse } from "./tail.js"

// Facts are counted over the last two hours before the session's last entry.
const WINDOW = 2 * 3600e3
const HEAD = 1 << 20
const TITLE_LENGTH = 100
const ENTRYPOINT = /^[a-z][a-z0-9-]{1,40}$/

// noted: see noted.js, of a session that came home from another machine.
export const newTranscript = (file, noted = null) => ({
    file, offset: 0, since: null, title: null, prompt: null, folder: null, model: null, effort: null,
    // The permission mode as far as this reading goes; how a session is woken, last-turn.js finds out.
    mode: null,
    fromEditor: false, ownPrompt: false, lastActivity: null,
    // The name of the program that ran its last turn. It stands in the system prompt, so with another one all is read anew at full price.
    entrypoint: null,
    errors: [], failedTests: [], calls: new Map(), unreadable: 0,
    // Trouble that lasts until the next good outcome of the same kind.
    apiTrouble: null, testTrouble: null, turnOpen: false,
    // The newest picture it has seen, when it was given what it works on now, and the last sentence it said.
    picture: null, taskSince: null, said: null,
    ...noted && { folder: noted.folder, mode: noted.mode, model: noted.model, effort: noted.effort, entrypoint: noted.entrypoint, fromEditor: noted.fromEditor, ownPrompt: noted.ownPrompt },
    noted,
})

const promptText = content => {
    const text = typeof content === "string" ? content : content.find(part => part.type === "text")?.text ?? ""
    return (text.match(/<command-args>([^]*?)<\/command-args>/)?.[1] ?? text).replace(/^(?:\s*\/\w+)+\s+/, "").trim()
}

function describe(transcript, entry, position) {
    if (entry.type === "ai-title") transcript.title = entry.aiTitle
    if (entry.type === "custom-title") transcript.title = entry.customTitle
    if (position >= (transcript.noted?.until ?? 0)) describeRun(transcript, entry)
    if (entry.type === "user" && !entry.isMeta && !entry.isSidechain && !transcript.prompt) {
        const text = promptText(entry.message.content)
        if (text && !text.startsWith("<")) transcript.prompt = Buffer.from(text.split("\n")[0].slice(0, TITLE_LENGTH)).toString()
    }
}
// How and where it runs.
function describeRun(transcript, entry) {
    if (entry.type === "permission-mode" && !entry.isSidechain) transcript.mode = entry.permissionMode
    // It also stands at each message, and in sessions without a window often nowhere else.
    if (entry.type === "user" && entry.permissionMode && !entry.isSidechain) transcript.mode = entry.permissionMode
    if (entry.type === "attachment" && entry.attachment.type === "auto_mode" && !entry.isSidechain) transcript.mode = entry.attachment.bypass === true ? "bypassPermissions" : "auto"
    // Sessions started by hand from inside VSCodium name it, too, but only they have a system prompt on record:
    // his wrapper program for the extension starts without one.
    if (entry.entrypoint === "claude-vscode") transcript.fromEditor = true
    if (ENTRYPOINT.test(entry.entrypoint) && !entry.isSidechain) transcript.entrypoint = entry.entrypoint
    if (entry.type === "attachment" && entry.attachment.type === "prompt_snapshot") transcript.ownPrompt = [entry.attachment.systemPrompt].flat().some(part => part?.text ?? part)
    if (entry.cwd && !entry.isSidechain) transcript.folder ??= entry.cwd
    if (entry.type === "assistant" && !entry.isSidechain && entry.message.model !== "<synthetic>") {
        transcript.model = entry.message.model
        transcript.effort = entry.effort ?? null
    }
}

// Whether the session still owed an answer after this entry.
function turnOpen(entry, before) {
    if (entry.type === "assistant") return !["end_turn", "stop_sequence", "max_tokens", "refusal"].includes(entry.message.stop_reason)
    if (entry.type !== "user" || entry.isMeta) return before
    return !/^(?:<local-command|\[Request interrupted)/.test(promptText(entry.message.content))
}

// Words of his or of another session, not the end of something it has started itself.
const isTask = ({ type, isMeta, origin, message }) => type === "user" && (!isMeta || origin?.kind === "peer")
    && !(Array.isArray(message.content) && message.content.some(part => part.type === "tool_result"))
    && !/^(?:<task-notification|<local-command|\[Request interrupted)/.test(promptText(message.content))

function noteWork(transcript, entry, position, wasOpen, at) {
    transcript.picture = pictureIn(entry, position, basename(transcript.file, ".jsonl")) ?? transcript.picture
    // While a call is unanswered such words say that it never will be: its process ended.
    if ((!wasOpen || transcript.calls.size) && isTask(entry)) {
        transcript.taskSince = at
        transcript.calls.clear()
    }
    const text = entry.type === "assistant" && entry.message.content.findLast(part => part.type === "text")?.text
    if (text) transcript.said = lastSentence(text)
}

function add(transcript, entry, position) {
    describe(transcript, entry, position)
    const at = Date.parse(entry.timestamp)
    if (entry.isSidechain || !["user", "assistant", "system"].includes(entry.type) || !at) return
    transcript.since ??= at
    transcript.lastActivity = at
    const wasOpen = transcript.turnOpen
    transcript.turnOpen = turnOpen(entry, wasOpen)
    noteWork(transcript, entry, position, wasOpen, at)
    const { error, failedTest, passedTest } = readFacts(entry, transcript.calls)
    if (entry.type === "assistant") transcript.apiTrouble = entry.isApiErrorMessage ? { text: error, at } : null
    if (failedTest) transcript.testTrouble = { text: `The newest test run failed: ${failedTest}`, at }
    if (passedTest) transcript.testTrouble = null
    if (error) transcript.errors.push({ text: error, at })
    // The same result looked at twice is one failed test run.
    if (failedTest && !transcript.failedTests.some(seen => seen.text === failedTest)) transcript.failedTests.push({ text: failedTest, at })
    transcript.since = Math.max(transcript.since, at - WINDOW)
    for (const list of [transcript.errors, transcript.failedTests]) while (list[0]?.at < at - WINDOW) list.shift()
}

// Reads what is new and shows every new entry to seen, with its position. Answers false when the file is gone.
export async function readOn(transcript, seen) {
    const handle = await openFile(transcript.file)
    if (!handle) return false
    const failure = await readNew(transcript, handle, seen).then(() => null, error => error)
    await handle.close()
    if (failure) throw failure
    return true
}

async function readNew(transcript, handle, seen) {
    const { size } = await handle.stat()
    if (size < transcript.offset) Object.assign(transcript, newTranscript(transcript.file, transcript.noted))
    const take = use => (line, at) => parse(line).then(entry => use(transcript, entry, at)).catch(() => { transcript.unreadable++ })
    if (!transcript.offset) {
        transcript.offset = await findStart(handle, size, WINDOW)
        await eachLine(handle, 0, Math.min(HEAD, transcript.offset), take(describe))
        // The first line of the tail is cut; it doesn't count as unreadable.
        if (transcript.offset) transcript.unreadable = -1
    }
    transcript.offset = await eachLine(handle, transcript.offset, size, take((transcript, entry, at) => {
        add(transcript, entry, at)
        seen(entry, at)
    }))
}
