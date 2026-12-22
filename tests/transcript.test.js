import assert from "node:assert/strict"
import { test } from "node:test"
import { at, ID, put } from "./world.js"

const { newTranscript, readOn } = await import("../server/transcript.js")

test("whether a session skips permission checks is what its transcript said last, in each of the three ways", async () => {
    const user = (permissionMode, more = {}) => ({ type: "user", timestamp: new Date().toISOString(), cwd: "/x", message: { role: "user", content: "x" }, ...permissionMode && { permissionMode }, ...more })
    const cases = [
        [null, user()],
        [true, user("bypassPermissions"), user()],
        [false, user("bypassPermissions"), user("default")],
        [false, user("bypassPermissions"), { type: "permission-mode", permissionMode: "default" }],
        [true, { type: "permission-mode", permissionMode: "default" }, { type: "attachment", attachment: { type: "auto_mode", bypass: true } }],
        [false, user("default"), user("bypassPermissions", { isSidechain: true })],
    ]
    for (const [index, [expected, ...entries]] of cases.entries()) {
        const name = `claude/projects/p/${ID(index)}.jsonl`, transcript = newTranscript(at(name))
        put(name, entries.map(entry => `${JSON.stringify(entry)}\n`).join(""))
        await readOn(transcript, () => {})
        assert.equal(transcript.skipsPermissions, expected, `case ${index}`)
    }
})
