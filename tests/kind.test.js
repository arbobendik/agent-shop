import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { at, ID, put, startLineOf } from "./world.js"

const { startedOn } = await import("../server/processes.js"), { readHolders } = await import("../server/registry.js"), { record, sessionOfId } = await import("../server/sessions.js")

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

test("a program that a session starts isn't taken for a second process on it, one that stays the same is", async () => {
    // A shell instead of Claude Code: its helpers show the shell's own line until they become another program.
    const run = (number, script) => spawn("bash", ["-c", script, "x", "--session-id", ID(number)], { argv0: "claude", stdio: "ignore" })
    const starter = run(20, "while :; do (sleep 0.05; exec true) & wait; done")
    await startLineOf(starter.pid, ID(20))
    for (let look = 0; look < 20; look++) assert.deepEqual((await startedOn(ID(20))).map(({ pid }) => pid), [starter.pid])
    starter.kill()
    const twin = run(21, "(sleep 9; true) & wait")
    await startLineOf(twin.pid, ID(21))
    await new Promise(resolve => setTimeout(resolve, 100))
    const both = await startedOn(ID(21))
    assert.deepEqual([both.length, both.some(({ pid }) => pid === twin.pid)], [2, true])
    for (const { pid } of both) process.kill(pid)
})
