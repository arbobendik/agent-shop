// What the extension remembers between starts (context.globalState, context.workspaceState): one JSON file each.
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// What he typed into chats and hasn't sent, by session.
export const draftsFile = home => join(home, "panel", "drafts.json")

export class Memory {
    values = {}
    readAt = 0
    constructor(file) {
        this.file = file
    }
    // Another folder's process may have written the shared file since.
    refresh() {
        if (!existsSync(this.file)) return
        const { mtimeMs } = statSync(this.file)
        if (mtimeMs === this.readAt) return
        this.values = JSON.parse(readFileSync(this.file, "utf8"))
        this.readAt = mtimeMs
    }
    keys() {
        this.refresh()
        return Object.keys(this.values)
    }
    get(key, fallback) {
        this.refresh()
        return this.values[key] ?? fallback
    }
    async update(key, value) {
        this.refresh()
        this.values[key] = value
        const next = `${this.file}.${process.pid}`
        writeFileSync(next, JSON.stringify(this.values))
        renameSync(next, this.file)
    }
    setKeysForSync() {}
}
