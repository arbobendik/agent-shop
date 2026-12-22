import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { at, ID, put } from "./world.js"

const { readHolders } = await import("../server/registry.js")

// A session without a lock, because the gate is only asked before one is resumed. Its process runs below this script.
async function below(script, number) {
    put(script, `const child = require("node:child_process").spawn("sh", ["-c", "read line; exit", "--input-format", "stream-json"], { stdio: ["pipe", "ignore", "ignore"] })
        console.log(child.pid)
        process.stdin.on("end", () => child.stdin.end()).resume()`)
    const parent = spawn(process.execPath, [at(script)], { stdio: ["pipe", "pipe", "inherit"] })
    const pid = Number(await new Promise(resolve => parent.stdout.once("data", resolve)))
    const procStart = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
    put(`claude/sessions/${pid}.json`, JSON.stringify({ pid, procStart, sessionId: ID(number), cwd: at("W"), startedAt: number }))
    const { kind } = (await readHolders()).find(({ id }) => id === ID(number))
    parent.stdin.end()
    return kind
}

test("a new conversation in the page isn't taken for one in VSCodium", async () => {
    assert.equal(await below("app/panel/host.js", 1), "panel")
    assert.equal(await below("editor/extensionHost.js", 2), "editor")
})
