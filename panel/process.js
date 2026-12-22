import { existsSync, readFileSync } from "node:fs"

// The number of the process that started this one; undefined when it is gone.
export function parentOf(pid) {
    const file = `/proc/${pid}/stat`
    return existsSync(file) ? Number(readFileSync(file, "utf8").split(") ").at(-1).split(" ")[1]) : undefined
}
