import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { at, ID, put, startLineOf } from "./world.js"

const { readHolders } = await import("../server/registry.js"), { record, sessionOfId } = await import("../server/sessions.js")

// A session without a lock, because the gate is only asked before one is resumed. Its process runs below this script.
async function below(script, number, start = ["--input-format", "stream-json"], isOurs = false) {
    put(script, `const child = require("node:child_process").spawn("sh", ["-c", "read line; exit", ...${JSON.stringify(start)}], { stdio: ["pipe", "ignore", "ignore"] })
        console.log(child.pid)
        process.stdin.on("end", () => child.stdin.end()).resume()`)
    const parent = spawn(process.execPath, [at(script)], { stdio: ["pipe", "pipe", "inherit"] })
    const pid = Number(await new Promise(resolve => parent.stdout.once("data", resolve)))
    await startLineOf(pid, start.at(-1))
    const procStart = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
    put(`claude/sessions/${pid}.json`, JSON.stringify({ pid, procStart, sessionId: ID(number), cwd: at("W"), startedAt: number }))
    if (isOurs) put(`home/locks/${ID(number)}`, `${pid} ${procStart} headless\n`)
    const holder = record(ID(number)).holder = (await readHolders()).find(({ id }) => id === ID(number))
    parent.stdin.end()
    return holder.kind
}

test("a new conversation in the page isn't taken for one in VSCodium", async () => {
    assert.equal(await below("app/panel/host.js", 1), "panel")
    assert.equal(await below("editor/extensionHost.js", 2), "editor")
})

test("a message can wait for the end of a turn only where the process ends with it", async () => {
    const STREAM = ["--input-format", "stream-json"], kinds = [
        ["headless", true, "x.js", ["-p", "--resume", "x"]],
        ["headless", false, "x.js", ["-p", ...STREAM]],
        ["headless", false, "x.js", ["--print", "--input-format=stream-json"]],
        ["headless", true, "x.js", ["-p", "--output-format", "stream-json"]],
        // Woken by the service through his wrapper program, which expects lines of JSON.
        ["headless", true, "x.js", ["-p", ...STREAM], true],
        ["editor", false, "editor/extensionHost.js", STREAM],
        ["panel", false, "app/panel/host.js", STREAM],
        ["terminal", false, "x.js", ["--resume", "x"]],
    ]
    for (const [index, [kind, canKeep, ...more]] of kinds.entries()) {
        const number = index + 3, [script, ...rest] = more
        assert.deepEqual([await below(script, number, ...rest), sessionOfId(ID(number)).canKeep], [kind, canKeep], rest[0].join(" "))
    }
})
