// Finding files of a folder by name, with ripgrep, as VSCodium does; and watching single ones.
import { spawn } from "node:child_process"
import { existsSync, watch } from "node:fs"
import { join, matchesGlob } from "node:path"
import { createInterface } from "node:readline"
import { EventEmitter, Uri } from "./basics.js"

export class RelativePattern {
    constructor(base, pattern) {
        this.base = base.uri?.fsPath ?? base.fsPath ?? base
        this.pattern = pattern
    }
}

// ripgrep's --iglob understands {a,b} and [aA]; a leading / ties a pattern to the folder.
export async function findFiles(folder, include, exclude, limit) {
    const globs = ["--glob", include, ...(exclude ? ["--glob", `!${exclude}`] : [])]
    const search = spawn("rg", ["--files", "--hidden", "--no-ignore", "--no-messages", ...globs], {
        cwd: folder,
        stdio: ["ignore", "pipe", "ignore"],
    })
    const found = []
    for await (const line of createInterface({ input: search.stdout })) {
        found.push(join(folder, line))
        if (found.length === limit) break
    }
    search.kill()
    return found
}

// Watches one folder, not the ones below it: the extension only asks for files directly in a folder.
export function watchFiles({ base, pattern }, ignoreCreate, ignoreChange, ignoreDelete) {
    const [created, changed, deleted] = [new EventEmitter(), new EventEmitter(), new EventEmitter()]
    const watcher = watch(base, (kind, name) => {
        if (!matchesGlob(name, pattern)) return
        const file = join(base, name)
        if (!existsSync(file)) return ignoreDelete || deleted.fire(Uri.file(file))
        if (kind === "rename") return ignoreCreate || created.fire(Uri.file(file))
        return ignoreChange || changed.fire(Uri.file(file))
    })
    return {
        onDidCreate: created.event,
        onDidChange: changed.event,
        onDidDelete: deleted.event,
        dispose: () => watcher.close(),
    }
}
