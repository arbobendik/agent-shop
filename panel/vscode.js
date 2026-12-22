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

export function createVscode({ folder, settings, memory, noteSaid, send, log, webUri }) {
    const documents = new Documents()
    const window = new Window({ send, log, webUri, documents, noteSaid })
    const root = { uri: Uri.file(folder), name: folder.split("/").at(-1), index: 0 }
    const isInside = path => path === folder || path.startsWith(folder + "/")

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
        extensions: { all: [], getExtension: () => undefined },
        languages: { getDiagnostics: uri => [], onDidChangeDiagnostics: NEVER },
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
    return { api, window, documents }
}
