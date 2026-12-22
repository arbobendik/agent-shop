import assert from "node:assert/strict"
import { test } from "node:test"
import { entriesOf } from "../server/conversation.js"

const timestamp = "2026-01-01T00:00:00.000Z", at = Date.parse(timestamp)
const message = '<cross-session-message from="uds:/x.sock" from-name="boss" from-mode="bypass">\nGo on.\n</cross-session-message>'

test("a line becomes entries with keys of their own", () => {
    const content = [{ type: "text", text: "Now." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]
    assert.deepEqual(entriesOf({ type: "assistant", timestamp, message: { content } }, 7), [
        { key: "7.0", at, role: "assistant", text: "Now." }, { key: "7.1", at, role: "tool", text: "ls", tool: "Bash", call: "t1" },
    ])
    const output = [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "x".repeat(5000) }]
    const [result] = entriesOf({ type: "user", timestamp, message: { content: output } }, 9)
    assert.deepEqual([result.text.length, result.length, result.error, result.call], [4000, 5000, true, "t1"])
})

test("messages of other sessions carry the sender's name, other insertions are left out", () => {
    const expected = [{ key: "0.0", at, role: "user", text: "Go on.", from: "boss" }]
    assert.deepEqual(entriesOf({ type: "attachment", timestamp, attachment: { type: "queued_command", prompt: message } }, 0), expected)
    assert.deepEqual(entriesOf({ type: "user", isMeta: true, timestamp, message: { content: `Another session:\n${message}` } }, 0), expected)
    assert.deepEqual(entriesOf({ type: "user", isMeta: true, timestamp, message: { content: "Base directory" } }, 0), [])
})

test("no message holds the service up, whatever it repeats of another session's marks", () => {
    for (const sign of ["<cross-session-message", '<cross-session-message from-name="', '<cross-session-message from-name="a">', "</cross-session-message>"]) {
        const start = performance.now()
        entriesOf({ type: "user", timestamp: new Date().toISOString(), message: { content: sign.repeat(200_000 / sign.length) } }, 1)
        assert.ok(performance.now() - start < 500, sign)
    }
})
