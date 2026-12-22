// Text documents as the extension sees them: files on disk and texts it provides itself (both sides of a diff).
import { readFile, writeFile } from "node:fs/promises"
import { Disposable, EventEmitter, Position, Range } from "./basics.js"

const DECODER = new TextDecoder()
const ENCODER = new TextEncoder()

export class TextDocument {
    version = 1
    isDirty = false
    isClosed = false
    constructor(documents, uri, text, isUntitled = false) {
        Object.assign(this, { documents, uri, text, isUntitled })
        this.fileName = uri.fsPath
        this.languageId = /\.(\w+)$/.exec(uri.path)?.[1] ?? "plaintext"
    }
    get eol() {
        return this.text.includes("\r\n") ? 2 : 1
    }
    get lines() {
        return this.text.split(/\r?\n/)
    }
    get lineCount() {
        return this.lines.length
    }
    getText(range) {
        return range ? this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end)) : this.text
    }
    lineAt(at) {
        const line = typeof at === "number" ? at : at.line
        const text = this.lines[line]
        return { lineNumber: line, text, range: new Range(line, 0, line, text.length) }
    }
    offsetAt({ line, character }) {
        const starts = [0]
        for (const end of this.text.matchAll(/\n/g)) starts.push(end.index + 1)
        if (line >= starts.length) return this.text.length
        return Math.min(starts[line] + character, (starts[line + 1] ?? this.text.length + 1) - 1)
    }
    positionAt(offset) {
        const before = this.text.slice(0, offset)
        return new Position(before.split("\n").length - 1, offset - (before.lastIndexOf("\n") + 1))
    }
    change(text, contentChanges) {
        this.text = text
        this.version++
        this.isDirty = true
        this.documents.changed.fire({ document: this, contentChanges, reason: undefined })
    }
    async save() {
        this.documents.willSave.fire({ document: this, reason: 1, waitUntil() {} })
        await this.documents.write(this.uri, this.text)
        this.isDirty = false
        this.documents.saved.fire(this)
        return true
    }
}

export class Documents {
    open = new Map()
    providers = new Map()
    opened = new EventEmitter()
    changed = new EventEmitter()
    willSave = new EventEmitter()
    saved = new EventEmitter()
    closed = new EventEmitter()

    provide(scheme, provider) {
        this.providers.set(scheme, provider)
        return new Disposable(() => this.providers.delete(scheme))
    }
    async read(uri) {
        const provider = this.providers.get(uri.scheme)
        if (provider?.provideTextDocumentContent) return provider.provideTextDocumentContent(uri)
        return DECODER.decode(provider ? provider.readFile(uri) : await readFile(uri.fsPath))
    }
    async write(uri, text) {
        const provider = this.providers.get(uri.scheme)
        if (provider) return provider.writeFile(uri, ENCODER.encode(text), { create: false, overwrite: true })
        return writeFile(uri.fsPath, text)
    }
    // An open document stays the same object; one without unsaved changes follows its source.
    async get(uri) {
        const known = this.open.get(uri.toString())
        if (known?.isDirty) return known
        const isUntitled = uri.scheme === "untitled"
        const text = isUntitled ? "" : await this.read(uri)
        if (known) {
            known.text = text
            return known
        }
        const document = new TextDocument(this, uri, text, isUntitled)
        this.open.set(uri.toString(), document)
        this.opened.fire(document)
        return document
    }
    close(uri) {
        const document = this.open.get(uri.toString())
        if (!document) return
        this.open.delete(uri.toString())
        document.isClosed = true
        this.closed.fire(document)
    }
}
