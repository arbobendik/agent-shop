import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Uri } from "../panel/basics.js"
import { Background } from "../panel/background.js"
import { Conversation } from "../panel/conversation.js"
import { Elsewhere } from "../panel/elsewhere.js"
import { talk } from "../panel/lines.js"
import { missingCalls } from "../panel/missing.js"
import { Settings } from "../panel/settings.js"
import { WebviewPanel } from "../panel/webview.js"
import { Window } from "../panel/window.js"

const START = { type: "launch_claude", channelId: "a" }
const SAY = { type: "io_message", message: { type: "user" } }

function conversation(mayAct = true) {
    const extension = [], view = []
    const bridge = new Conversation({ toExtension: said => extension.push(said), toView: ({ message }) => view.push(message), mayAct: () => mayAct })
    return { bridge, extension, view }
}

test("a chat that is only looked at starts nothing; his message does", () => {
    const { bridge, extension } = conversation()
    for (const said of [START, { type: "request", channelId: "a", request: { type: "get_applied_settings" } }]) bridge.fromView(said)
    bridge.fromView({ type: "request", channelId: "a", request: { type: "get_context_usage" } })
    assert.equal(extension.length, 0)
    bridge.fromView({ ...SAY, channelId: "a" })
    assert.deepEqual(extension.map(({ type }) => type), ["launch_claude", "request", "io_message"])
})

test("while read-only his message starts nothing either", () => {
    const { bridge, extension, view } = conversation(false)
    bridge.fromView(START)
    bridge.fromView({ ...SAY, channelId: "a" })
    assert.equal(extension.length, 0)
    assert.match(view.at(-1).error, /read-only/)
})

test("only a new conversation he asked for and hasn't begun counts as empty", () => {
    const panel = session => new WebviewPanel({ mayAct: true, holders: new Map(), send() {} }, "chat", "", session)
    const [asked, forked, known] = [null, undefined, "s"].map(panel)
    assert.deepEqual([asked, forked, known].map(({ isEmpty }) => isEmpty), [true, false, false])
    asked.conversation.fromView(START)
    assert.ok(asked.isEmpty)
    asked.conversation.fromView({ ...SAY, channelId: "a" })
    assert.ok(!asked.isEmpty)
})

test("a new view gets the running process and the open question", () => {
    const { bridge, extension, view } = conversation()
    bridge.fromView(START)
    bridge.fromView({ ...SAY, channelId: "a" })
    const tell = message => bridge.fromExtension({ type: "from-extension", message: { channelId: "a", ...message } })
    tell({ type: "io_message", message: { type: "system", subtype: "init", session_id: "s" } })
    tell({ type: "request", requestId: "q", request: { type: "tool_permission_request" } })
    extension.length = view.length = 0
    bridge.fromView({ type: "request", channelId: "", request: { type: "init" } })
    bridge.fromView({ type: "launch_claude", channelId: "b", resume: "s" })
    assert.deepEqual(extension.map(({ channelId }) => channelId), ["a"])
    assert.deepEqual(view.map(({ type, channelId }) => [type, channelId]), [["io_message", "b"], ["request", "b"]])
})

test("the editor's settings are read with comments and trailing commas, what must be so wins", () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-shop-")), editorFile = join(folder, "settings.json")
    writeFileSync(editorFile, '{ // "x": 1,\n "a.url": "http://x, }", /* , */ "a.list": [1, 2, ],\n}')
    const manifest = { contributes: { configuration: { properties: { "a.on": { default: true } } } } }
    const settings = new Settings({ editorFile, ownFile: join(folder, "own.json"), manifest, forced: { "a.list": [] } })
    settings.watchers.forEach(watcher => watcher.close())
    assert.deepEqual(["url", "list", "on"].map(key => settings.section("a").get(key)), ["http://x, }", [], true])
})

test("what an updated extension asks for and we lack is found in its program", () => {
    const program = 'var a=D(require("vscode"),1),b=1;a.window.known();a.window.fresh();x.workspace.createThing();a.Kind.One'
    assert.deepEqual(missingCalls(program, { window: { known() {} }, workspace: {} }), ["Kind", "window.fresh", "workspace.createThing"])
})

async function background(...answers) {
    const file = join(mkdtempSync(join(tmpdir(), "agent-shop-")), "socket"), heard = [], events = []
    const server = createServer(socket => {
        const say = talk(socket, message => {
            heard.push(message)
            answers.shift()?.(say, socket)
        })
        answers.shift()?.(say, socket)
    })
    await new Promise(resolve => server.listen(file, resolve))
    const one = new Background({ onMessage: (_, message) => events.push(message), onEnd: (_, reason) => events.push(reason) })
    one.connect(file)
    return { one, heard, events, close: () => server.close() }
}
const HELLO = { type: "hello", pid: 1, folder: "/x", panels: [{ panel: "old", title: "t" }] }

test("what is said to a background process before it listens reaches it, a late word on a closed panel is dropped", async () => {
    const { one, heard, events, close } = await background(
        say => setTimeout(say, 50, HELLO),
        () => {},
        say => ["gone", "title"].forEach(type => say({ type, panel: "old" })) ?? say({ type: "opened", panel: "new", viewType: "claudeVSCodePanel" }),
        (_, socket) => socket.destroy(),
    )
    one.send({ type: "taken" })
    assert.equal(await one.open("s"), "new")
    assert.deepEqual(heard.map(({ type }) => type), ["taken", "open"])
    await assert.rejects(one.view("new"), { status: 503, message: /ended/ })
    assert.deepEqual(events.map(event => event.type ?? event), ["hello", "gone", "The background process of this chat ended."])
    close()
})

test("a chat that was begun for a service that ended meanwhile is found by the next one", async () => {
    const { one, close } = await background(say => say({ ...HELLO, panels: [] }), say => say({ type: "reveal", panel: "begun" }), (_, socket) => socket.destroy())
    assert.equal(await one.open("s"), "begun")
    assert.equal(one.panels.get("begun").session, "s")
    one.send({ type: "enough" })
    close()
})

test("a question stands until it is answered, the first answer counts", async () => {
    const sent = [], window = new Window({ send: event => sent.push(event) })
    window.speaker = "p"
    const answer = window.message("warning", "Really?", ["Yes", "No"])
    const { tile } = sent.at(-1)
    window.showTilesAgain("p")
    assert.deepEqual(sent.at(-1).tile, tile)
    window.answer(tile.id, "No")
    window.answer(tile.id, "Yes")
    assert.equal(await answer, "No")
    assert.equal(sent.at(-1).tile.kind, "close")
    window.showTilesAgain("p")
    assert.equal(sent.length, 3)
})

function elsewhere(...outcomes) {
    const shown = [], said = [], back = []
    const one = new Elsewhere({ session: "s", giveBack: text => back.push(text), show: message => shown.push(message), say: async text => said.push(text) && outcomes.shift() })
    one.set({ pid: 7, kind: "terminal", state: "idle" })
    return { one, shown, said, back }
}
const HIS = content => ({ type: "io_message", message: { type: "user", uuid: "u", message: { role: "user", content } } })

test("his words go to the process that runs the session and stand in the chat once", async () => {
    const { one, shown, said } = elsewhere({ delivered: true })
    one.take(HIS([{ type: "text", text: "go on" }]))
    one.read({ type: "user", message: { content: '<cross-session-message from="x">\ngo on\n</cross-session-message>' } })
    one.read({ type: "user", message: { content: "something else" } })
    assert.deepEqual(said, ["go on"])
    assert.deepEqual(shown.map(({ type, command_uuid }) => command_uuid ?? type), ["u", "user"])
})

test("what can't reach that process is said, and the turn it didn't start is over", async () => {
    const { one, shown, said, back } = elsewhere({ error: "Not delivered: held back" })
    one.take(HIS([{ type: "image" }, { type: "text", text: "see" }]))
    await Promise.resolve()
    one.take(HIS("again"))
    await new Promise(resolve => setImmediate(resolve))
    one.set({ pid: 7, kind: "terminal", state: "waiting" })
    assert.deepEqual(said, ["again"])
    assert.deepEqual(back, ["see", "again"])
    const words = shown.filter(({ subtype }) => subtype === "informational").map(({ content }) => content)
    assert.match(words[0], /only text/)
    assert.equal(words[1], "Not delivered: held back")
    assert.match(words[2], /in a terminal \(process 7\).*only there/)
    assert.equal(shown.filter(({ type }) => type === "result").length, 2)
})

test("a terminal command waits for his click, a file tile closes once", async () => {
    const sent = [], window = new Window({ folder: "/x", send: event => sent.push(event) })
    window.speaker = "p"
    const started = new Promise(resolve => window.terminalStarted.event(resolve))
    window.terminalReady.event(({ shellIntegration }) => shellIntegration.executeCommand("claude"))
    const terminal = window.createTerminal({ name: "Claude Code" })
    assert.equal((await started).terminal, terminal)
    const { id, ...tile } = sent[0].tile
    assert.deepEqual(tile, { kind: "terminal", folder: "/x", command: "claude" })
    await window.act(id, "run")
    assert.match(sent.pop().tile.text, /read-only/)
    await window.act(id, "close")
    await window.act(id, "close")
    assert.deepEqual(sent.slice(1).map(({ tile }) => tile), [{ id, kind: "close" }])
})

test("a picture or a PDF isn't read as text: the page gets its place and shows it itself", async () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-shop-")), sent = [], window = new Window({ folder, send: event => sent.push(event) })
    for (const name of ["plot 1.PNG", "paper.pdf"]) {
        writeFileSync(join(folder, name), "x")
        const uri = Uri.file(join(folder, name))
        await assert.rejects(window.showTextDocument(uri), /This isn't a text/)
        await window.showFile(uri)
        assert.deepEqual(sent.pop().tile, { id: uri.toString(), kind: "file", path: join(folder, name), title: name })
        await window.act(uri.toString(), "close")
        assert.equal(window.tiles.size, 0)
    }
    await assert.rejects(window.showTextDocument(Uri.file(join(folder, "none.png"))), /ENOENT/)
})
