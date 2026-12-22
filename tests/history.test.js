import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { eraseHistory, historyOf } from "../server/history.js"

const folder = mkdtempSync(join(tmpdir(), "agent-shop-test-")), file = join(folder, "history.jsonl")
after(() => rmSync(folder, { recursive: true }))
const line = (sessionId, display, hash) => JSON.stringify({ display, pastedContents: hash ? { 1: { contentHash: hash } } : {}, timestamp: 1, project: "/x", sessionId })

test("only the session's lines are emptied, in place, and every line stays valid", async () => {
    const lines = [line("b", "first", "shared"), line("a", "mine ünï 🙂", "own"), line("a", "mine", "shared"), line("b", "a")]
    writeFileSync(file, lines.join("\n") + "\n")
    const { lines: found, shared } = await historyOf("a", file)
    assert.deepEqual([found.map(({ pasted }) => pasted).flat(), [...shared]], [["own", "shared"], ["shared"]])
    await eraseHistory("a", file)
    const after = readFileSync(file, "utf8")
    assert.equal(Buffer.byteLength(after), Buffer.byteLength(lines.join("\n") + "\n"))
    assert.deepEqual(after.split("\n").filter(Boolean).map(line => JSON.parse(line).display), ["first", "", "", "a"])
    assert.equal(after.split("\n")[0], lines[0])
    assert.deepEqual((await historyOf("a", file)).lines, [])
})
