// The installed extension of the editor. It is read from its own folder; nothing of it is part of this repository.
import { existsSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const EXTENSIONS_FOLDER = join(homedir(), ".vscode-oss", "extensions")
const EXTENSION_NAME = /^anthropic\.claude-code-(\d+)\.(\d+)\.(\d+)-linux-x64$/
const VIEW_FILE = /^(anthropic\.claude-code-[\d.]+-linux-x64)\/(?:webview|resources)(?:\/[\w-]+(?:\.[\w-]+)*)+$/

// The folder of its newest version, or null. Looked up each time: the editor replaces it while the service runs.
export function installedExtension() {
    const version = name => EXTENSION_NAME.exec(name).slice(1).map(Number)
    const names = existsSync(EXTENSIONS_FOLDER) ? readdirSync(EXTENSIONS_FOLDER).filter(name => EXTENSION_NAME.test(name)) : []
    names.sort((a, b) => version(a).reduce((order, part, i) => order || part - version(b)[i], 0))
    return names.length > 0 ? join(EXTENSIONS_FOLDER, names.at(-1)) : null
}

// A file its views load, named with the version's folder, or null.
export const viewFile = name => (VIEW_FILE.test(name) ? join(EXTENSIONS_FOLDER, name) : null)
