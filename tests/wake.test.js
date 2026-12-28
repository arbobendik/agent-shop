import assert from "node:assert/strict"
import { chmodSync, mkdirSync, readFileSync, watch } from "node:fs"
import { after, test } from "node:test"
import { at, ENVIRONMENT, ID, living, put } from "./world.js"

// Instead of systemd: that it was asked is written down, and the process is a living one.
put("bin/systemd-run", `#!/bin/sh\necho > ${at("started/one")}\n`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)
process.env.PATH = `${at("bin")}:${process.env.PATH}`
put("home/locks/gate")
mkdirSync(at("started"))
const { deliver, noticeMessage, sendHisText, wakeInChat } = await import("../server/messages.js"), { applySettings, record } = await import("../server/sessions.js")
const { newTranscript, readOn } = await import("../server/transcript.js"), { Conversation } = await import("../panel/conversation.js")
applySettings({ chat: true, buttons: true, environment: ENVIRONMENT })
after(() => setTimeout(process.exit, 500).unref())

let number = 0
// Sends "go on" to an ended session that ran in this mode: {answer, asked: what its chat was asked, isHeadless}.
async function sent(mode, words, chat = () => ({ reason: null })) {
    const id = ID(++number), asked = [], entry = more => JSON.stringify({ sessionId: id, cwd: at("w"), timestamp: "2026-01-01T00:00:00.000Z", ...more })
    put(`claude/projects/p/${id}.jsonl`, `${entry({ type: "user", permissionMode: mode, message: { role: "user", content: "x" } })}\n${entry({ type: "assistant", effort: "low", message: { model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "y" }] } })}\n`)
    await readOn(record(id).transcript = newTranscript(at(`claude/projects/p/${id}.jsonl`)), () => {})
    const read = () => noticeMessage(id, { type: "user", message: { content: "go on" } })
    wakeInChat(async what => {
        asked.push(what)
        const answer = chat()
        if (answer.reason === null) read()
        return answer
    })
    let isHeadless = false
    const watcher = watch(at("started"), () => {
        isHeadless = true
        read()
    })
    const answer = await deliver(id, "go on", { his: true, words, wanted: () => true, tries: 1 }).then(answer => answer, ({ message }) => message)
    watcher.close()
    return { answer: answer.delivered ? answer.missing ?? "delivered" : answer, asked: asked.map(({ session, folder, text }) => [session === id, folder, text]), isHeadless }
}

test("his words wake a session in its chat, and so does everything when it asks for permissions", async () => {
    mkdirSync(at("w"))
    put("pid", String((await living(null, at("w"))).pid))
    const inChat = { answer: "delivered", asked: [[true, at("w"), "go on"]], isHeadless: false }
    for (const mode of ["bypassPermissions", "default", "plan"]) assert.deepEqual(await sent(mode, true), inChat, mode)
    for (const mode of ["default", "acceptEdits", "auto"]) assert.deepEqual(await sent(mode, false), inChat, mode)
    assert.deepEqual(await sent("bypassPermissions", false), { answer: "delivered", asked: [], isHeadless: true })
})

test("without its chat only when that can't come, and then he hears what is missing", async () => {
    const { answer, isHeadless } = await sent("default", true, () => ({ missing: "no extension" }))
    assert.deepEqual([answer, isHeadless], ["The session was woken without its chat and can't ask you anything until it ends: no extension.", true])
    const refused = await sent("default", true, () => ({ reason: "Another process runs this session now." }))
    assert.deepEqual([refused.answer, refused.isHeadless], ["Another process runs this session now.", false])
})

test("a session that runs in its chat gets every message there, also while it asks for permissions", async () => {
    const child = await living(50, at("w")), start = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19], asked = []
    put(`home/locks/${ID(50)}`, `${child.pid} ${start} panel\n`)
    wakeInChat(async ({ session, text }) => {
        asked.push([session, text])
        setTimeout(noticeMessage, 10, ID(50), { type: "user", message: { content: text } })
        return { reason: null }
    })
    for (const text of ["one", "two"]) assert.equal((await deliver(ID(50), text, { his: true, wanted: () => true })).delivered, true)
    assert.deepEqual(asked, [[ID(50), "one"], [ID(50), "two"]])
    // Asked again by a page that was loaded anew: the same answer, and nothing is sent twice.
    const say = more => new Promise((resolve, reject) => sendHisText(null, { writeHead() { return this }, setHeader() {}, end: body => resolve(JSON.parse(body)) }, [null, ID(50)], { text: "three", ...more }).catch(reject))
    await assert.rejects(say({ again: true }), /Nobody knows whether this arrived/)
    const [first, second] = await Promise.all([say({}), say({ again: true })])
    assert.deepEqual([first.delivered, second, asked.length], [true, first, 3])
})

// Words from outside of the view, before it is there or after. said: what the extension answers.
async function written(isOpen, said, holder = null) {
    const extension = [], back = [], bridge = new Conversation({
        toExtension: message => extension.push(message), toView() {}, mayAct: () => true, holderOf: () => holder, ownOf: async () => ({ mode: "plan" }), say: async () => ({}), giveBack: text => back.push(text),
    })
    if (isOpen) bridge.fromView({ type: "launch_claude", channelId: "a", resume: ID(1), permissionMode: "default" })
    const answer = bridge.write(ID(1), at("w"), "go on")
    while (!extension.length && !holder) await new Promise(setImmediate)
    if (said) bridge.fromExtension({ message: { channelId: extension[0].channelId, ...said } })
    const reason = await answer
    bridge.fromView({ type: "close_channel", channelId: "a" })
    assert.deepEqual(back, [])
    return { reason, extension: extension.filter(({ type }) => type !== "close_channel").map(({ type, resume, permissionMode, message }) => [type, resume ?? message.message.content[0].text, permissionMode].filter(Boolean)) }
}

test("words from outside of the full view start the session as those in it do", async () => {
    const heard = { type: "io_message", message: { type: "system", subtype: "init", session_id: ID(1) } }, started = [["launch_claude", ID(1), "plan"], ["io_message", "go on"]]
    for (const isOpen of [false, true]) assert.deepEqual(await written(isOpen, heard), { reason: null, extension: started })
    const held = await written(true, { type: "close_channel", error: "Error: session s is held by process 7 (x); not started." })
    assert.equal(held.reason, "session s is held by process 7 (x); not started.")
    assert.deepEqual(await written(true, null, { pid: 7, kind: "terminal", state: "idle" }), { reason: "Another process runs this session now.", extension: [] })
})
