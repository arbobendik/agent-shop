import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

// The number of the process that started this one; undefined when it is gone.
export function parentOf(pid) {
    const file = `/proc/${pid}/stat`
    return existsSync(file) ? Number(readFileSync(file, "utf8").split(") ").at(-1).split(" ")[1]) : undefined
}

// The other processes in the systemd unit of this one.
export function besides(pid) {
    const group = `/proc/${pid}/cgroup`
    if (!existsSync(group)) return []
    const list = join("/sys/fs/cgroup", readFileSync(group, "utf8").trim().split("::").at(-1), "cgroup.procs")
    return existsSync(list)
        ? readFileSync(list, "utf8")
              .split("\n")
              .filter(Boolean)
              .map(Number)
              .filter(other => other !== pid)
        : []
}
