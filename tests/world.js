// A small world of its own for a test: a configuration folder, a home of the service and work folders. Import it before the server's modules.
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after } from "node:test"

export const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-shop-test-")))
const processes = []
after(() => {
    processes.forEach(process => process.kill("SIGKILL"))
    rmSync(root, { recursive: true, force: true })
})
Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(root, "claude"), AGENT_SHOP_HOME: join(root, "home"), AGENT_SHOP_TMP: join(root, "tmp"), AGENT_SHOP_CACHE: join(root, "cache") })
for (const folder of ["claude/sessions", "claude/projects/p", "home"]) mkdirSync(join(root, folder), { recursive: true })

// Other tests can run at the same moment, and the service looks through all processes of the machine for one on a session: so no
// two worlds have the same ids.
const WORLD = randomBytes(6).toString("hex")
export const ID = number => `${String(number).padStart(8, "0")}-0000-4000-8000-${WORLD}`
// What everything that a test starts must get: a configuration of its own, and an address where no API is.
export const ENVIRONMENT = { CLAUDE_CONFIG_DIR: join(root, "claude"), ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }
Object.assign(process.env, ENVIRONMENT)
export const at = (...names) => join(root, ...names)
export const there = (...names) => existsSync(at(...names))
export function put(name, text = "x") {
    mkdirSync(dirname(at(name)), { recursive: true })
    writeFileSync(at(name), text)
}
// For a file that another process may read in this moment: it sees the old one or the new one.
export function putWhole(name, text) {
    put(`${name}.new`, text)
    renameSync(at(`${name}.new`), at(name))
}
// No test ever reaches the real systemd, which would start real sessions with the owner's configuration: without a stand-in of its own a
// test gets this one, whichever part of it runs alone.
for (const name of ["systemd-run", "systemctl"]) {
    put(`bin/${name}`, `#!/bin/sh\necho "A test has no ${name}." >&2\nexit 1\n`)
    chmodSync(at("bin", name), 0o755)
}
process.env.PATH = `${at("bin")}:${process.env.PATH}`

// A session that has been in these folders, one after the other.
export function session(number, ...folders) {
    const line = cwd => JSON.stringify({ type: "user", sessionId: ID(number), timestamp: new Date().toISOString(), cwd, message: { role: "user", content: "x" } })
    for (const folder of folders) mkdirSync(folder, { recursive: true })
    put(`claude/projects/p/${ID(number)}.jsonl`, folders.map(folder => `${line(folder)}\n`).join(""))
}
const startOf = pid => readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
// The system says that a process has started a moment before its start line can be read: until then it is empty, that of the
// process that started it, or a mixture of both. last: the last part of its own.
export async function startLineOf(pid, last) {
    while (!readFileSync(`/proc/${pid}/cmdline`, "utf8").endsWith(`\0${last}\0`)) await new Promise(setImmediate)
}
// A process that looks like Claude Code, working in this folder. Without a number it isn't in the registry. starter: it is one
// without a window, started by the session of that number, or by none (0).
export async function living(number, folder, starter = null) {
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: starter ? ID(starter) : "" }
    const child = starter === null ? spawn("sleep", ["300"], { argv0: "claude", cwd: folder, stdio: "ignore" })
        : spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)", "--", "-p"], { env, cwd: folder, stdio: "ignore" })
    processes.push(child)
    await new Promise(resolve => child.once("spawn", resolve))
    await startLineOf(child.pid, starter === null ? "300" : "-p")
    if (number) put(`claude/sessions/${child.pid}.json`, JSON.stringify({ pid: child.pid, procStart: startOf(child.pid), sessionId: ID(number), cwd: folder, startedAt: 1, name: `live-${number}` }))
    return child
}
// The head and the end of a PNG that says it has this size, with some words in between instead of points.
export function png(width = 4, height = 3, words = "") {
    const head = Buffer.from("89504e470d0a1a0a0000000d4948445200000000000000000800000000", "hex")
    head.writeUInt32BE(width, 16)
    head.writeUInt32BE(height, 20)
    return Buffer.concat([head, Buffer.alloc(4), Buffer.from(words), Buffer.from("IEND....")])
}
