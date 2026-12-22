// Our replacement for require("vscode"): what the extension asks of its editor, answered by the page and this process.
import { randomUUID } from "node:crypto"
import { relative } from "node:path"
import { stat } from "node:fs/promises"
import { Disposable, EventEmitter, Uri } from "./basics.js"
import { Documents } from "./documents.js"
import { findFiles, watchFiles } from "./files.js"
import * as types from "./types.js"
import { Window } from "./window.js"

// The version of the editor interface we follow; the extension reads it to decide what it may use.
const EDITOR_VERSION = "1.106.0"
const NEVER = new EventEmitter().event
const NOT_HERE = {
    "workbench.action.openSettings":
        "These settings are those of VSCodium. Change them there (Settings, search for claudeCode); they count here at once.",
    "vscode.openFolder": "Another folder can't be opened here, only in VSCodium.",
    revealFileInOS: "The page can't open the file manager.",
}

export function createVscode({ folder, version, settings, memory, noteSaid, drafts, send, log, webUri }) {
    const documents = new Documents()
    const window = new Window({ folder, version, send, log, webUri, documents, noteSaid, drafts })
    const commands = new Map()
    const root = { uri: Uri.file(folder), name: folder.split("/").at(-1), index: 0 }
    const isInside = path => path === folder || path.startsWith(folder + "/")

    // Commands of the editor itself. The ones about its window layout have no meaning in the page.
    const layout = async () => {}
    const EDITOR_COMMANDS = {
        setContext: layout,
        "workbench.action.lockEditorGroup": layout,
        "workbench.action.pinEditor": layout,
        "workbench.action.moveEditorToNewWindow": layout,
        "workbench.action.focusFirstEditorGroup": layout,
        // Follows an untitled document, which offers that itself.
        "workbench.action.files.saveAs": layout,
        "vscode.diff": (original, modified, title) => window.showDiff(original, modified, title),
        "vscode.changes": (title, changes) => window.showChanges(title, changes),
        "vscode.open": uri => window.showFile(uri),
        "workbench.action.reloadWindow": async () => send({ type: "restart" }),
    }
    const executeCommand = async (id, ...args) => {
        const command = commands.get(id) ?? EDITOR_COMMANDS[id]
        if (!command) {
            window.message("info", NOT_HERE[id] ?? `Not available here: ${id}`, [])
            return undefined
        }
        return command(...args)
    }

    const applyEdit = async ({ replacements }) => {
        for (const { uri, range, text } of replacements) {
            const document = await documents.get(uri)
            const start = document.offsetAt(range.start)
            const end = document.offsetAt(range.end)
            const next = document.text.slice(0, start) + text + document.text.slice(end)
            document.change(next, [{ range, rangeOffset: start, rangeLength: end - start, text }])
            if (window.tiles.has(uri.toString())) window.changeTile(uri.toString(), { kind: "change", text: next })
        }
        return true
    }

    const api = {
        version: EDITOR_VERSION,
        ...types,
        env: {
            appName: "agent-shop",
            uriScheme: "agent-shop",
            uiKind: 1,
            shell: process.env.SHELL,
            remoteName: undefined,
            machineId: memory.get("machineId") ?? randomUUID(),
            sessionId: randomUUID(),
            isTelemetryEnabled: false,
            onDidChangeTelemetryEnabled: NEVER,
            clipboard: {
                writeText: async text => send({ type: "clipboard", panel: window.speaker, text }),
            },
            openExternal: async target => {
                window.tile({ kind: "link", url: String(target) })
                return true
            },
        },
        commands: {
            registerCommand: (id, run) => {
                commands.set(id, run)
                return new Disposable(() => commands.delete(id))
            },
            executeCommand,
            getCommands: async () => [...commands.keys(), ...Object.keys(EDITOR_COMMANDS)],
        },
        extensions: { all: [], getExtension: () => undefined },
        languages: { getDiagnostics: uri => [], onDidChangeDiagnostics: NEVER },
        window: {
            state: { focused: true, active: true },
            terminals: [],
            activeTerminal: undefined,
            activeNotebookEditor: undefined,
            tabGroups: window.tabGroups,
            get activeTextEditor() {
                return window.activeTextEditor
            },
            get visibleTextEditors() {
                return window.visibleTextEditors
            },
            createWebviewPanel: (...args) => window.createWebviewPanel(...args),
            createOutputChannel: name => window.createOutputChannel(name),
            createTerminal: options => window.createTerminal(options ?? {}),
            createStatusBarItem: () => window.createStatusBarItem(),
            createTextEditorDecorationType: () => new Disposable(() => {}),
            setStatusBarMessage: text => window.setStatusBarMessage(text),
            showTextDocument: target => window.showTextDocument(target),
            showInformationMessage: (text, ...rest) => window.message("info", text, rest),
            showWarningMessage: (text, ...rest) => window.message("warning", text, rest),
            showErrorMessage: (text, ...rest) => window.message("error", text, rest),
            showInputBox: ({ prompt, placeHolder, value }) => window.ask({ input: true, text: prompt, placeHolder, value }),
            showQuickPick: async (items, options) => {
                const list = await items
                const choices = list.map(item => item.label ?? item)
                const choice = await window.ask({ pick: true, text: options?.placeHolder ?? options?.title, choices })
                return list[choices.indexOf(choice)]
            },
            withProgress: ({ title }, run) => {
                window.message("info", title, [])
                return run({ report() {} }, { isCancellationRequested: false, onCancellationRequested: NEVER })
            },
            // The page opens panels only; side bar views, links into the editor and restored tabs don't occur.
            registerWebviewViewProvider: () => new Disposable(() => {}),
            registerWebviewPanelSerializer: () => new Disposable(() => {}),
            registerUriHandler: () => new Disposable(() => {}),
            onDidChangeActiveTextEditor: window.activeEditorChanged.event,
            onDidChangeTextEditorSelection: window.selectionChanged.event,
            onDidChangeVisibleTextEditors: window.visibleEditorsChanged.event,
            onDidChangeTerminalShellIntegration: window.terminalReady.event,
            onDidStartTerminalShellExecution: window.terminalStarted.event,
            onDidEndTerminalShellExecution: NEVER,
        },
        workspace: {
            isTrusted: true,
            rootPath: folder,
            workspaceFile: undefined,
            workspaceFolders: [root],
            fs: { stat: uri => stat(uri.fsPath) },
            get textDocuments() {
                return [...documents.open.values()]
            },
            getConfiguration: section => settings.section(section),
            getWorkspaceFolder: uri => (uri.scheme === "file" && isInside(uri.path) ? root : undefined),
            asRelativePath: target => {
                const path = target.fsPath ?? target
                return isInside(path) ? relative(folder, path) : path
            },
            findFiles: async (include, exclude, limit) => (await findFiles(folder, include, exclude, limit)).map(Uri.file),
            createFileSystemWatcher: watchFiles,
            openTextDocument: target => documents.get(typeof target === "string" ? Uri.file(target) : target),
            applyEdit,
            registerFileSystemProvider: (scheme, provider) => documents.provide(scheme, provider),
            registerTextDocumentContentProvider: (scheme, provider) => documents.provide(scheme, provider),
            onDidChangeConfiguration: settings.changed.event,
            onDidChangeWorkspaceFolders: NEVER,
            onDidOpenTextDocument: documents.opened.event,
            onDidChangeTextDocument: documents.changed.event,
            onWillSaveTextDocument: documents.willSave.event,
            onDidSaveTextDocument: documents.saved.event,
            onDidCloseTextDocument: documents.closed.event,
        },
    }
    return { api, window, documents, commands }
}
