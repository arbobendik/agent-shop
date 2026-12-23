// The background process of one folder: runs the installed extension's background part against our replacement.
// Started by panels.js as a unit of its own, so that it outlives a restart of the service; both talk over a socket.
import fs, { mkdirSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import Module from "node:module"
import { dirname, join } from "node:path"
import { answers, createCalls, listenAs } from "./address.js"
import { Uri } from "./basics.js"
import { draftsFile, Memory } from "./memory.js"
import { missingCalls } from "./missing.js"
import { remember } from "./probe.js"
import { parentOf } from "./process.js"
import { forced, Settings } from "./settings.js"
import { createVscode } from "./vscode.js"

const { folder, extension, home, editorSettings, socketFile, key, code } = JSON.parse(process.argv[2])
// Never two for one folder: the one that is there keeps its chats, and the service finds it.
if (await answers(socketFile)) process.exit(0)
const START_PROGRAM = join(import.meta.dirname, "start")
const EXTENSION_FILE = join(extension, "extension.js")
const EDITOR_LOCK = /\/ide\/\d+\.lock$/

const send = message => {
    calls.tellAll(message)
    if (message.type === "gone") queueMicrotask(endIfUnused)
}
const log = (level, text) => console.log(`${level}: ${text}`)
const calls = createCalls({
    hello: () => hello(),
    onMessage: message => RECEIVE[message.type](message),
    onError: error => log("warn", `service: ${error.message}`),
})
const manifest = JSON.parse(readFileSync(join(extension, "package.json"), "utf8"))
const storage = join(home, "panel")
mkdirSync(storage, { recursive: true, mode: 0o700 })

const settings = new Settings({
    editorFile: editorSettings,
    ownFile: join(storage, "settings.json"),
    manifest,
    forced: forced(START_PROGRAM),
})
// start runs his own wrapper program inside ours.
const passWrapper = () => {
    process.env.AGENT_SHOP_INNER_WRAPPER = settings.editor["claudeCode.claudeProcessWrapper"] ?? ""
}
passWrapper()
settings.changed.event(passWrapper)
process.env.AGENT_SHOP_HOME = home

const globalState = new Memory(join(storage, "state.json"))
const workspaceState = new Memory(join(storage, `state-${key}.json`))
const drafts = new Memory(draftsFile(home))
const noteSaid = message => remember(home, folder, message)
const webUri = uri => uri.with({ scheme: "http", authority: "", path: uri.path.replace(dirname(extension), "/extension") }).path
const { api, window, documents, commands } = createVscode({
    folder,
    version: manifest.version,
    settings,
    memory: globalState,
    noteSaid,
    drafts,
    send,
    log,
    webUri,
})
await globalState.update("machineId", api.env.machineId)

const missing = missingCalls(readFileSync(EXTENSION_FILE, "utf8"), api)

// The extension announces itself in ~/.claude/ide as an editor that sessions in a terminal can use. The page is none.
const extensionFs = {
    ...fs,
    writeFileSync: (file, ...rest) => (EDITOR_LOCK.test(file) ? undefined : fs.writeFileSync(file, ...rest)),
}
const load = Module._load
Module._load = (request, parent, isMain) => {
    if (request === "vscode") return api
    if (request === "fs" && parent?.filename === EXTENSION_FILE) return extensionFs
    return load(request, parent, isMain)
}

// The editor writes such errors of an extension into its log and goes on; so do we.
for (const kind of ["uncaughtException", "unhandledRejection"]) process.on(kind, error => log("error", `${kind}: ${error?.stack ?? error}`))

const variables = new Map()
const context = {
    subscriptions: [],
    globalState,
    workspaceState,
    extensionMode: api.ExtensionMode.Production,
    extensionPath: extension,
    extensionUri: Uri.file(extension),
    extension: { id: `${manifest.publisher}.${manifest.name}`, packageJSON: manifest, extensionPath: extension },
    globalStorageUri: Uri.file(join(storage, "storage")),
    asAbsolutePath: path => join(extension, path),
    environmentVariableCollection: {
        get: name => variables.get(name),
        replace: (name, value) => variables.set(name, { value }),
    },
}
const { activate, deactivate } = createRequire(EXTENSION_FILE)(EXTENSION_FILE)
await activate(context)

const panel = id => window.panels.get(id)
const describe = ({ id, title, viewType, session, conversation }) => ({
    panel: id,
    title,
    viewType,
    session: conversation.channels.values().next().value?.session ?? session,
})
const hello = () => ({
    type: "hello",
    folder,
    pid: process.pid,
    code,
    version: manifest.version,
    extension,
    missing,
    // One that began before this could be done stays after an update.
    writes: true,
    memory: process.memoryUsage.rss(),
    panels: [...window.panels.values()].map(describe),
})

async function end() {
    await deactivate()
    for (const part of context.subscriptions.toReversed()) part.dispose()
    process.exit(0)
}
async function endIfUnused() {
    if (window.panels.size === 0) await endWith({ type: "ending" })
}
async function endWith(lastWord) {
    if (!calls.server.listening) return
    // Gone before the service hears of it: the next process puts its own there.
    rmSync(socketFile, { force: true })
    calls.server.close()
    send(lastWord)
    await end()
}

// The service has newer code: this process goes as soon as nothing would be lost, and tells what its successor needs. A
// session that runs, a question he hasn't answered, words of his on their way, and an empty chat keep it here, and he isn't
// interrupted while he types. atOnce: the page is loaded anew in this moment anyway.
const TYPING = 5000
let isLeaving = false
function leaveIfFree(atOnce = false) {
    if (!isLeaving) return
    const panels = [...window.panels.values()]
    const { questions, messages, typedAt } = window
    const isBusy = panels.some(({ conversation, isEmpty, view }) => conversation.runs || (isEmpty && view && !atOnce))
    const typesFor = atOnce ? 0 : typedAt + TYPING - Date.now()
    if (typesFor > 0) setTimeout(leaveIfFree, typesFor)
    if (isBusy || questions.size > 0 || messages.size > 0 || typesFor > 0) return send({ type: "stays" })
    endWith({ type: "left", panels: panels.map(({ id, session, state }) => ({ panel: id, session, state, tiles: window.tilesOf(id) })) })
}
window.freed = leaveIfFree

// Closing the chat ends nothing: a panel with a running process stays here, unseen, and opens again as it was.
function closePanel(closed) {
    if (!closed.conversation.runs) closed.dispose()
}

let opened = Promise.resolve()
const RECEIVE = {
    // One after the other: a panel that appears belongs to the session that is being opened.
    // kept: what the process before this one left for the chat, {state, tiles}.
    open: ({ session, prompt, kept }) => {
        opened = opened.then(async () => {
            // One he hasn't begun yet is shown again instead of a second one.
            const empty = !session && [...window.panels.values()].find(panel => panel.isEmpty)
            if (empty) return empty.reveal()
            window.opening = session ?? null
            window.kept = kept
            const failure = await api.commands.executeCommand("claude-vscode.primaryEditor.open", session, prompt).then(
                () => null,
                error => error,
            )
            window.opening = window.kept = undefined
            if (failure) send({ type: "unopened", reason: `The extension can't open this chat: ${failure.message}` })
        })
    },
    // His words for the ended session of a panel, which wakes it up.
    write: ({ request, panel: id, session, text }) => {
        panel(id)
            .conversation.write(session, folder, text)
            .then(reason => send({ type: "written", request, reason }))
    },
    view: ({ request, panel: id }) => send({ type: "view", request, ...panel(id).startView() }),
    frame: ({ panel: id, said }) => {
        window.speaker = id
        panel(id).receive(said)
    },
    visible: ({ panel: id, visible }) => panel(id).setVisible(visible),
    answer: ({ id, value }) => window.answer(id, value),
    act: ({ id, action, value }) => window.act(id, action, value),
    // Who runs a session now, or null. One that another process took is no longer ours: our process ends at once.
    holder: ({ session, holder }) => {
        const other = holder && parentOf(holder.pid) !== process.pid
        if (other) window.holders.set(session, holder)
        else window.holders.delete(session)
        for (const { conversation } of window.panels.values()) {
            if (other) conversation.release(session)
            conversation.noteHolder(session)
        }
    },
    said: message => window.said(message),
    // A message that had to wait is lost: its process ended before it read it.
    undelivered: ({ session }) => {
        for (const { conversation } of window.panels.values()) conversation.lost(session)
    },
    deleted: ({ session }) => {
        for (const its of window.panels.values())
            if (its.session === session) {
                its.conversation.end()
                its.dispose({ reason: "This session was deleted." })
            }
    },
    actions: ({ allowed }) => {
        window.mayAct = allowed
    },
    close: ({ panel: id }) => closePanel(panel(id)),
    leave: ({ atOnce }) => {
        isLeaving = true
        leaveIfFree(atOnce)
    },
}
if (!(await listenAs(calls.server, socketFile, join(storage, `${key}.${process.pid}`)))) await end()
