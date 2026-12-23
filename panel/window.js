// The editor window as the extension sees it. Its tabs are tiles and panels of the page.
import { randomUUID } from "node:crypto"
import { realpath } from "node:fs/promises"
import { Disposable, EventEmitter, Selection, Uri } from "./basics.js"
import { openEditor, openTerminal } from "./programs.js"
import { WebviewPanel } from "./webview.js"
import { isText } from "../server/file-kind.js"

const isTextFile = async ({ scheme, fsPath }) => scheme !== "file" || isText(fsPath, await realpath(fsPath))

export class TabInputText {
    constructor(uri) {
        this.uri = uri
    }
}
export class TabInputTextDiff {
    constructor(original, modified) {
        Object.assign(this, { original, modified })
    }
}
export class TabInputWebview {
    constructor(viewType) {
        this.viewType = viewType
    }
}
export class TabInputTerminal {}

export class Window {
    panels = new Map()
    questions = new Map()
    // Tiles that are open now, for a page that is loaded anew.
    tiles = new Map()
    tabs = []
    tabsChanged = new EventEmitter()
    groupsChanged = new EventEmitter()
    visibleEditorsChanged = new EventEmitter()
    activeEditorChanged = new EventEmitter()
    selectionChanged = new EventEmitter()
    editors = new Map()
    terminalReady = new EventEmitter()
    terminalStarted = new EventEmitter()
    mayAct = false
    // Called when something that keeps this process here may be over.
    freed = () => {}
    // When he last typed into a chat.
    typedAt = 0
    // Sessions that a process other than ours runs: {pid, kind, state}.
    holders = new Map()
    messages = new Map()
    // The session a panel is being opened for, null for a new conversation; undefined when the extension opens one itself.
    opening = undefined
    // version: of the extension.
    constructor({ folder, version, send, log, webUri, documents, noteSaid, drafts }) {
        Object.assign(this, { folder, version, send, log, webUri, documents, noteSaid, drafts })
        const window = this
        this.group = {
            viewColumn: 1,
            isActive: true,
            get tabs() {
                return window.tabs
            },
            get activeTab() {
                return window.activeTab
            },
        }
        this.tabGroups = {
            all: [this.group],
            activeTabGroup: this.group,
            onDidChangeTabs: this.tabsChanged.event,
            onDidChangeTabGroups: this.groupsChanged.event,
            close: async tabs => {
                for (const tab of [tabs].flat()) tab.close()
                return true
            },
        }
    }
    openTab(label, input, close) {
        const tab = { label, input, group: this.group, isActive: true, isDirty: false, isPinned: false, isPreview: false, close }
        this.tabs.push(tab)
        this.activeTab = tab
        this.tabsChanged.fire({ opened: [tab], closed: [], changed: [] })
        return tab
    }
    closeTab(tab) {
        this.tabs = this.tabs.filter(other => other !== tab)
        if (this.activeTab === tab) this.activeTab = this.tabs.at(-1)
        this.tabsChanged.fire({ opened: [], closed: [tab], changed: [] })
    }
    createWebviewPanel(viewType, title) {
        const panel = new WebviewPanel(this, viewType, title, this.opening)
        const { kept } = this
        if (kept) {
            panel.state = kept.state
            queueMicrotask(() => this.restoreTiles(panel.id, kept.tiles))
        }
        this.panels.set(panel.id, panel)
        panel.tab = this.openTab(title, new TabInputWebview(`mainThreadWebview-${viewType}`), () => panel.dispose())
        // The extension sets the view's HTML right after this call.
        queueMicrotask(() => this.send({ type: "opened", panel: panel.id, title, viewType, beside: this.speaker }))
        return panel
    }
    // A tile belongs to the panel that spoke last: its message is what made the extension ask.
    tile(tile) {
        const event = { type: "tile", panel: this.speaker, tile }
        if (tile.id) this.tiles.set(tile.id, event)
        this.send(event)
    }
    // For a view that is loaded anew.
    showTilesAgain(panel) {
        for (const event of this.tiles.values()) if (event.panel === panel) this.send(event)
    }
    changeTile(id, change) {
        const { panel, tile } = this.tiles.get(id)
        if (change.kind === "close") this.tiles.delete(id)
        else Object.assign(tile, change, { kind: tile.kind })
        this.send({ type: "tile", panel, tile: { id, ...change } })
    }
    ask(question) {
        const id = randomUUID()
        return new Promise(resolve => {
            this.questions.set(id, resolve)
            this.tile({ kind: "question", id, ...question })
        })
    }
    // Answered already, perhaps in another window of the page: the first answer counts.
    answer(id, value) {
        if (!this.questions.has(id)) return
        this.questions.get(id)(value ?? undefined)
        this.questions.delete(id)
        this.changeTile(id, { kind: "close" })
        this.freed()
    }
    tilesOf(panel) {
        return [...this.tiles.values()].filter(event => event.panel === panel).map(({ tile }) => tile)
    }
    // Tiles from the process before this one. A file is opened again, for the extension too.
    restoreTiles(panel, tiles) {
        for (const tile of tiles) {
            this.speaker = panel
            if (tile.kind === "text" && tile.scheme === "file")
                this.showFile(Uri.file(tile.path)).catch(error => this.log("warn", `${tile.path}: ${error.message}`))
            else this.tile(tile)
        }
    }
    // Sends his text to a session that another process runs; the service answers with `said`.
    say(session, text) {
        const request = randomUUID()
        return new Promise(resolve => {
            this.messages.set(request, resolve)
            this.send({ type: "say", request, session, text })
        })
    }
    said({ request, outcome }) {
        this.messages.get(request)(outcome)
        this.messages.delete(request)
        this.freed()
    }
    message(severity, text, rest) {
        const options = rest[0] && typeof rest[0] === "object" && !("title" in rest[0]) ? rest.shift() : {}
        if (rest.length === 0) {
            this.tile({ kind: "notice", severity, text, detail: options.detail })
            return Promise.resolve(undefined)
        }
        const choices = rest.map(item => item.title ?? item)
        return this.ask({ severity, text, detail: options.detail, choices }).then(choice => rest[choices.indexOf(choice)])
    }
    get visibleTextEditors() {
        return [...this.editors.values()]
    }
    showEditor(id, document, label, input, tile) {
        const window = this
        const close = () => {
            window.editors.delete(id)
            window.closeTab(tab)
            window.documents.close(document.uri)
            window.changeTile(id, { kind: "close" })
            window.visibleEditorsChanged.fire(window.visibleTextEditors)
        }
        let selection = new Selection(0, 0, 0, 0)
        const editor = {
            document,
            viewColumn: 1,
            options: {},
            close,
            get selection() {
                return selection
            },
            set selection(next) {
                selection = next
                window.changeTile(id, { kind: "select", selection })
            },
            get selections() {
                return [selection]
            },
            revealRange() {},
            setDecorations() {},
        }
        this.editors.set(id, editor)
        const tab = this.openTab(label, input, close)
        this.tile({ id, title: label, ...tile })
        this.visibleEditorsChanged.fire(this.visibleTextEditors)
        return editor
    }
    // What isn't text is shown by the page itself; only its place goes there.
    async showFile(uri) {
        if (await isTextFile(uri)) return this.showTextDocument(uri)
        this.tile({ id: uri.toString(), kind: "file", path: uri.fsPath, title: uri.path.split("/").at(-1) })
    }
    async showTextDocument(target) {
        // As in VSCodium: the extension then asks for it with the command vscode.open.
        if (!target.uri && !(await isTextFile(target))) throw new Error("This isn't a text.")
        const document = target.uri ? target : await this.documents.get(target)
        const { uri } = document
        this.editors.has(uri.toString()) && this.tabs.find(tab => tab.input.uri?.toString() === uri.toString()).close()
        const label = uri.path.split("/").at(-1)
        // A text that is no file yet, such as an exported conversation: he saves it with the browser.
        if (document.isUntitled) return this.tile({ id: randomUUID(), kind: "save", name: label, text: document.getText() })
        // Of a link the page shows where it leads.
        const real = uri.scheme === "file" ? await realpath(uri.fsPath) : undefined
        const tile = { kind: "text", path: uri.fsPath, real, scheme: uri.scheme, text: document.getText() }
        return this.showEditor(uri.toString(), document, label, new TabInputText(uri), tile)
    }
    async showDiff(original, modified, title) {
        const [before, after] = [await this.documents.get(original), await this.documents.get(modified)]
        const tile = { kind: "diff", path: modified.fsPath, before: before.getText(), after: after.getText() }
        this.showEditor(modified.toString(), after, title, new TabInputTextDiff(original, modified), tile)
    }
    // Several files with changes at once, one below the other: [[file, text before, text after]].
    async showChanges(title, changes) {
        const read = async uri => (uri ? (await this.documents.get(uri)).getText() : "")
        const files = await Promise.all(
            changes.map(async ([uri, before, after]) => ({ path: uri.fsPath, before: await read(before), after: await read(after) })),
        )
        this.tile({ id: randomUUID(), kind: "changes", title, files })
    }
    // A command stands above the chat until he has it run in a terminal of his desktop.
    createTerminal({ name, cwd }) {
        const folder = cwd?.fsPath ?? cwd ?? this.folder
        const terminal = {
            name,
            show() {},
            dispose() {},
            sendText: command => this.tile({ id: randomUUID(), kind: "terminal", folder, command }),
        }
        const executeCommand = command => {
            terminal.sendText(command)
            this.terminalStarted.fire({ terminal })
        }
        setTimeout(() => this.terminalReady.fire({ terminal, shellIntegration: { executeCommand } }))
        return terminal
    }
    // His clicks on what stands above or beside a chat.
    ACTIONS = {
        close: id => {
            if (this.editors.has(id)) this.editors.get(id).close()
            else this.changeTile(id, { kind: "close" })
        },
        run: (id, { folder, command }) => {
            this.changeTile(id, { kind: "close" })
            return openTerminal(folder, command)
        },
        // value: the line of a file, or which one of several changed files.
        edit: (id, { path, files }, value = 0) => (files ? openEditor(files[value].path, 1) : openEditor(path, Number(value))),
    }
    async act(id, action, value) {
        // Closed already, perhaps in another window of the page.
        if (!this.tiles.has(id)) return
        if (action !== "close" && !this.mayAct) return this.message("info", "The service is read-only for now: nothing is opened.", [])
        const trouble = await this.ACTIONS[action](id, this.tiles.get(id).tile, value)
        if (trouble) this.message("error", trouble, [])
    }
    createOutputChannel(name) {
        const line =
            level =>
            (...parts) =>
                this.log(level, `${name}: ${parts.map(String).join(" ")}`)
        return {
            name,
            trace() {},
            debug() {},
            info: line("info"),
            warn: line("warn"),
            error: line("error"),
            appendLine: line("info"),
            append: line("info"),
            show: () => this.tile({ kind: "log" }),
            dispose() {},
        }
    }
    createStatusBarItem() {
        return { show() {}, hide() {}, dispose() {} }
    }
    setStatusBarMessage(text) {
        this.tile({ kind: "notice", severity: "info", text })
        return new Disposable(() => {})
    }
}
