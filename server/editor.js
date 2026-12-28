// His settings of the extension in VSCodium, only read.
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { parse } from "./tail.js"
import { EDITOR_SETTINGS, editorFile } from "./test-home.js"

const SETTINGS = join(homedir(), EDITOR_SETTINGS)
// The file is JSON with comments and trailing commas; strings stay as they are.
const EXTRAS = /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[^]*?\*\/|,(?=(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)*[}\]])/g

export async function readEditorSettings() {
    const settings = await parse((await readFile(editorFile(SETTINGS), "utf8")).replace(EXTRAS, "$1"))
    const variables = settings["claudeCode.environmentVariables"] ?? []
    return { wrapper: settings["claudeCode.claudeProcessWrapper"] ?? null, environment: Object.fromEntries(variables.map(({ name, value }) => [name, value])) }
}
