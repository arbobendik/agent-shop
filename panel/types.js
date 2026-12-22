// The editor interface's fixed parts: numbers with names, and small classes, as the extension uses them.
import { Range } from "./basics.js"

export { Disposable, EventEmitter, Position, Range, Selection, Uri } from "./basics.js"
export { RelativePattern } from "./files.js"
export { TabInputTerminal, TabInputText, TabInputTextDiff, TabInputWebview } from "./window.js"

export class FileSystemError extends Error {
    static FileNotFound(uri) {
        return Object.assign(new FileSystemError(`File not found: ${uri}`), { code: "FileNotFound" })
    }
    static Unavailable(uri) {
        return Object.assign(new FileSystemError(`Not available: ${uri}`), { code: "Unavailable" })
    }
}

export class WorkspaceEdit {
    replacements = []
    replace(uri, range, text) {
        this.replacements.push({ uri, range, text })
    }
    insert(uri, position, text) {
        this.replace(uri, new Range(position, position), text)
    }
}

export class ThemeColor {
    constructor(id) {
        this.id = id
    }
}

export const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 }
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 }
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 }
export const EndOfLine = { LF: 1, CRLF: 2 }
export const ExtensionMode = { Production: 1, Development: 2, Test: 3 }
export const FileChangeType = { Changed: 1, Created: 2, Deleted: 3 }
export const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 }
export const ProgressLocation = { SourceControl: 1, Window: 10, Notification: 15 }
export const StatusBarAlignment = { Left: 1, Right: 2 }
export const TextDocumentChangeReason = { Undo: 1, Redo: 2 }
export const TextEditorRevealType = { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 }
export const UIKind = { Desktop: 1, Web: 2 }
// Read once while the extension loads; there are no notebooks here.
export const NotebookCellOutputItem = { error: () => ({ mime: "application/vnd.code.notebook.error" }) }
