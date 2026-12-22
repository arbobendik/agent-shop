// What the extension asks of the editor that our replacement lacks: read from its program text, so that an update
// that needs something new is noticed at the start and not at some click.
const ALIAS = /([\w$]+)=[\w$]+\(require\("vscode"\),1\)/g
const NAMESPACES = [
    "window",
    "workspace",
    "commands",
    "env",
    "languages",
    "extensions",
    "comments",
    "debug",
    "tasks",
    "scm",
    "lm",
    "chat",
    "authentication",
    "notebooks",
    "tests",
    "l10n",
]
// The extension also hands the whole interface to functions of its own, under other names.
const HANDED_ON = /\.(window|workspace|commands|languages)\.((?:create|show|register|onDid|onWill|open|find|apply)\w+)/g

export function missingCalls(program, api) {
    const aliases = [...new Set([...program.matchAll(ALIAS)].map(match => match[1].replaceAll("$", "\\$")))]
    const use = new RegExp(`(?<![\\w$.])(?:${aliases.join("|")})\\.([a-zA-Z]\\w+)(?:\\.([a-zA-Z]\\w*))?`, "g")
    const missing = new Set()
    for (const [, name, member] of program.matchAll(use)) {
        if (!(name in api)) missing.add(name)
        else if (NAMESPACES.includes(name) && member && !(member in api[name])) missing.add(`${name}.${member}`)
    }
    for (const [, name, member] of program.matchAll(HANDED_ON)) if (!(member in api[name])) missing.add(`${name}.${member}`)
    return [...missing].sort()
}
