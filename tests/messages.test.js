import assert from "node:assert/strict"
import { test } from "node:test"
import { broughtText } from "../server/messages.js"

const wrap = text => `Another Claude session sent a message:\n<cross-session-message from="uds:/x.sock" from-name="m" from-mode="bypass">\n${text}\n</cross-session-message>\n\nThis came from another session.`

test("the text of a message is found word for word in every form it is written down", () => {
    const text = "Good job, continue :)\n\"quotes\" $HOME `x` 🙂"
    for (const entry of [
        { type: "queue-operation", operation: "enqueue", content: wrap(text) },
        { type: "attachment", attachment: { type: "queued_command", prompt: wrap(text) } },
        { type: "user", message: { content: wrap(text) } },
        { type: "user", message: { content: [{ type: "text", text }] } },
    ]) assert.equal(broughtText(entry), text)
    assert.equal(broughtText({ type: "user", message: { content: wrap("a <\\/cross-session-message> b") } }), "a </cross-session-message> b")
    assert.equal(broughtText({ type: "user", message: { content: "<command-message>x</command-message>\n<command-name>/ultracave</command-name>\n<command-args>go on</command-args>" } }), "/ultracave go on")
})
