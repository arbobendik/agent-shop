import assert from "node:assert/strict"
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at } from "./world.js"

const { Conversation } = await import("../panel/conversation.js")
const FILE = at("claude/projects/p/s.jsonl")
const line = text => `${JSON.stringify({ type: "user", uuid: text, message: { role: "user", content: text } })}\n`
const say = (uuid, content) => ({ type: "io_message", channelId: "a", message: { type: "user", uuid, message: { role: "user", content } } })

// His words woke a process, but another one was faster.
async function refused(end) {
    const view = [], extension = [], back = []
    let holder = null
    mkdirSync(dirname(FILE), { recursive: true })
    writeFileSync(FILE, line("old"))
    const bridge = new Conversation({
        toExtension: said => extension.push(said), toView: ({ message }) => view.push(message), giveBack: text => back.push(text),
        mayAct: () => true, holderOf: () => holder,
    })
    bridge.fromView({ type: "request", channelId: "", request: { type: "get_session_request", sessionId: "s" } })
    bridge.fromView({ type: "launch_claude", channelId: "a", resume: "s" })
    appendFileSync(FILE, line("read before"))
    await wait(100)
    bridge.fromView(say("u1", "one"))
    bridge.fromView(say("u2", [{ type: "text", text: "two" }]))
    bridge.fromView({ type: "request", channelId: "a", requestId: "q", request: { type: "get_context_usage" } })
    holder = { pid: 7, kind: "terminal", state: "idle" }
    end(bridge)
    appendFileSync(FILE, line("theirs"))
    await wait(100)
    bridge.fromView({ type: "close_channel", channelId: "a" })
    const shown = view.filter(({ type }) => type === "io_message").map(({ message }) => message)
    return {
        back, answered: view.filter(({ type }) => type === "response").map(({ requestId }) => requestId), closed: view.some(({ type }) => type === "close_channel"),
        notes: shown.filter(({ subtype }) => subtype === "informational").map(({ content }) => content), read: shown.filter(({ type }) => type === "user").map(({ uuid }) => uuid),
    }
}

test("words for a process that the gate refused come back, and the chat goes on from the file", async () => {
    const error = "Error: Claude Code process exited with code 1. stderr: agent-shop: session s is held by process 7 (x); not started.\n"
    assert.deepEqual(await refused(bridge => bridge.fromExtension({ message: { type: "close_channel", channelId: "a", error } })), {
        back: ["one\n\ntwo"], answered: ["q"], closed: false, notes: ["Not delivered: session s is held by process 7 (x); not started."], read: ["read before", "theirs"],
    })
})

test("the same when the page hears of the other process first", async () => {
    const { back, notes, read } = await refused(bridge => bridge.release("s"))
    assert.deepEqual([back, notes, read], [["one\n\ntwo"], ["Not delivered: another process has just taken the session."], ["read before", "theirs"]])
})
