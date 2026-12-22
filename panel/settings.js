// Settings: his VSCodium file is only read; what the panel changes itself lies in a file of ours and wins.
import { existsSync, readFileSync, writeFileSync, watch } from "node:fs"
import { basename, dirname } from "node:path"
import { EventEmitter } from "./basics.js"

// What the editor itself answers for settings outside of the extension's own list.
const EDITOR_DEFAULTS = {
    "files.autoSave": "off",
    "files.exclude": { "**/.git": true, "**/.svn": true, "**/.hg": true, "**/.DS_Store": true, "**/Thumbs.db": true },
    "search.exclude": { "**/node_modules": true, "**/bower_components": true, "**/*.code-search": true },
    "search.useIgnoreFiles": true,
}
const STRING_COMMENT_OR_COMMA = /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\/|,(?=(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*[}\]])/g

const readJson = file => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8").replace(STRING_COMMENT_OR_COMMA, "$1") || "{}") : {})

// What the panel gives whatever the files say. Looking at a chat changes nothing, so nothing is archived by itself here.
export const forced = startProgram => ({
    "claudeCode.claudeProcessWrapper": startProgram,
    "claudeCode.preferredLocation": "panel",
    "claudeCode.archiveInactiveSessions": 0,
})

export class Settings {
    changed = new EventEmitter()

    // forced: values the panel must give whatever the files say.
    constructor({ editorFile, ownFile, manifest, forced }) {
        Object.assign(this, { editorFile, ownFile, forced })
        const properties = manifest.contributes.configuration.properties
        this.defaults = { ...EDITOR_DEFAULTS }
        for (const [key, { default: value }] of Object.entries(properties)) if (value !== undefined) this.defaults[key] = value
        this.read()
        this.watchers = [editorFile, ownFile].map(file => watch(dirname(file), (_, name) => name === basename(file) && this.reload()))
    }
    read() {
        this.editor = readJson(this.editorFile)
        this.own = readJson(this.ownFile)
    }
    reload() {
        const before = { ...this.editor, ...this.own }
        this.read()
        const after = { ...this.editor, ...this.own }
        const keys = Object.keys({ ...before, ...after }).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        if (keys.length > 0) this.announce(keys)
    }
    announce(keys) {
        const affectsConfiguration = section => keys.some(key => key === section || key.startsWith(section + "."))
        this.changed.fire({ affectsConfiguration })
    }
    value(key) {
        return this.forced[key] ?? this.own[key] ?? this.editor[key] ?? this.defaults[key]
    }
    section(section) {
        const full = key => (section ? `${section}.${key}` : key)
        return {
            get: (key, fallback) => this.value(full(key)) ?? fallback,
            has: key => this.value(full(key)) !== undefined,
            inspect: key => ({
                key: full(key),
                defaultValue: this.defaults[full(key)],
                globalValue: this.forced[full(key)] ?? this.own[full(key)] ?? this.editor[full(key)],
            }),
            update: async (key, value) => {
                this.own = { ...readJson(this.ownFile), [full(key)]: value }
                writeFileSync(this.ownFile, JSON.stringify(this.own, null, 2))
                this.announce([full(key)])
            },
        }
    }
}
