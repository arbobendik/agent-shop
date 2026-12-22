import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { at, ID as numbered, living, put } from "./world.js"

// Other tests look for processes on their sessions while these start some.
const ID = number => numbered(9000 + number)

// Instead of systemd: the start line is written down, and the process is a living one.
put("bin/systemd-run", `#!/bin/sh\nfor part; do printf '%s\\n' "$part"; done > ${at("line")}\n`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)
process.env.PATH = `${at("bin")}:${process.env.PATH}`
put("claude/settings.json", JSON.stringify({ model: "gemini-4-neon", permissions: { defaultMode: "bypassPermissions" } }))
put("home/locks/gate")
const { keepChoice, ownOf, versionIn } = await import("../panel/own.js"), { startSession } = await import("../server/gate.js")
const { Conversation } = await import("../panel/conversation.js"), { sizeOf } = await import("../panel/follow.js")
after(() => setTimeout(process.exit, 500).unref())

const START = join(import.meta.dirname, "..", "panel", "start"), OLD = "2.1.321"
let second = 0
// A session whose turns were run like this, one after the other: {asked, effort, mode, version}.
function ran(number, ...turns) {
    const time = () => new Date(Date.UTC(2026, 11, 22, 0, 0, second++)).toISOString(), entry = more => JSON.stringify({ sessionId: ID(number), cwd: at("w"), timestamp: time(), ...more })
    const lines = turns.flatMap(({ asked, effort = "medium", mode, version = OLD }) => [
        entry({ type: "user", permissionMode: mode, message: { role: "user", content: "x" } }),
        entry({ type: "assistant", version, effort, requestedModel: asked, message: { model: asked.replace("[1m]", ""), stop_reason: "end_turn", content: [{ type: "text", text: "y" }] } }),
    ])
    put(`claude/projects/p/${ID(number)}.jsonl`, `${lines.join("\n")}\n`)
}
// What the extension's program would be started with.
function startedAs(number, ...more) {
    const program = at(`anthropic.claude-code-${OLD}-linux-x64/claude`)
    put(`anthropic.claude-code-${OLD}-linux-x64/claude`, "#!/bin/sh\necho \"$@\"\n")
    chmodSync(program, 0o755)
    return execFileSync(START, [program, "--verbose", ...more, `--resume=${ID(number)}`], { encoding: "utf8" }).trim()
}

test("a session is run like its last turn, or as he has chosen in its chat since", async () => {
    ran(1, { asked: "claude-opus-5-6[1m]", effort: "high", mode: "bypassPermissions" }, { asked: "claude-sonnet-5-5", effort: "low", mode: "plan" })
    assert.deepEqual(await ownOf(ID(1), OLD), { model: "claude-sonnet-5-5", effort: "low", mode: "plan" })
    await keepChoice(ID(1), "model", "claude-haiku-5-5")
    await keepChoice(ID(1), "mode", "acceptEdits")
    assert.deepEqual(await ownOf(ID(1), OLD), { model: "claude-haiku-5-5", effort: "low", mode: "acceptEdits" })
    second += 1e6
    ran(1, { asked: "claude-opus-5-5", effort: "high", mode: "default" })
    assert.deepEqual(await ownOf(ID(1), OLD), { model: "claude-opus-5-5", effort: "high", mode: "default" })
    put(`claude/projects/p/${ID(2)}.jsonl`, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "x" } })}\n`)
    assert.deepEqual([await ownOf(ID(2), OLD), await ownOf(ID(99), OLD)], [null, null])
})

test("the large context of a newer program is asked for by name where an older one goes on", async () => {
    ran(3, { asked: "claude-opus-5-6", mode: "default", version: "2.1.354" })
    assert.deepEqual([(await ownOf(ID(3), OLD)).model, (await ownOf(ID(3), "2.1.354")).model, (await ownOf(ID(3))).model], ["claude-opus-5-6[1m]", "claude-opus-5-6", "claude-opus-5-6"])
    ran(3, { asked: "claude-opus-5-6", mode: "default", version: OLD })
    assert.equal((await ownOf(ID(3), OLD)).model, "claude-opus-5-6")
    ran(3, { asked: "gemini-4-neon", mode: "default", version: "2.1.354" })
    assert.equal((await ownOf(ID(3), OLD)).model, "gemini-4-neon")
    assert.equal(versionIn(`/x/anthropic.claude-code-${OLD}-linux-x64/resources/claude`), OLD)
})

test("the extension's program is started with the session's own, never with more rights than it had", () => {
    const allowed = "--allow-dangerously-skip-permissions"
    ran(4, { asked: "claude-sonnet-5-5", effort: "low", mode: "default" })
    assert.equal(startedAs(4, "--permission-mode=bypassPermissions", allowed), `--verbose --permission-mode=default ${allowed} --resume ${ID(4)} --model claude-sonnet-5-5 --effort low`)
    ran(5, { asked: "claude-sonnet-5-5", effort: "low", mode: "bypassPermissions" })
    assert.match(startedAs(5, "--permission-mode=default", allowed), /--permission-mode=bypassPermissions/)
    assert.match(startedAs(5, "--permission-mode=default"), /--permission-mode=default/)
    assert.match(startedAs(5, "--model=claude-haiku-5-5"), /--model=claude-haiku-5-5 --resume \S+ --effort low$/)
})

test("the service starts a session in its own mode and never leaves that to his default", async () => {
    const line = async mode => {
        put("pid", String((await living(null, at("claude"))).pid))
        await startSession({ id: ID(100 + second++), folder: at("claude"), model: "m", effort: "low", mode, prompt: "x", resume: true })
        return readFileSync(at("line"), "utf8").split("\n").filter((part, index, parts) => /permission/.test(part) || parts[index - 1] === "--permission-mode").join(" ")
    }
    assert.equal(await line("plan"), "--permission-mode plan")
    assert.equal(await line("default"), "--permission-mode default")
    assert.equal(await line(null), "--permission-mode default")
    assert.equal(await line("bypassPermissions"), "--dangerously-skip-permissions")
})

test("the view hears what the session has, once it knows the models, and his choice is kept when the process took it", async () => {
    const shown = [], chosen = [], sent = [], own = { model: "claude-opus-5-6[1m]", effort: "medium", mode: "plan" }
    ran(6, { asked: "claude-opus-5-6[1m]", mode: "plan" })
    const chat = new Conversation({ toExtension: message => sent.push(message), toView: ({ message }) => shown.push(message), mayAct: () => true, sessionOf: () => ID(6), ownOf: async () => own, chose: (...choice) => chosen.push(choice) })
    const settled = () => new Promise(resolve => setTimeout(resolve, 20)), request = (requestId, request, channelId = "a") => chat.fromView({ type: "request", requestId, channelId, request })
    const statuses = () => shown.filter(({ message }) => message?.subtype === "status").map(({ message }) => message.permissionMode ?? message.connectSnapshot)
    request("i", { type: "init" }, undefined)
    chat.readTo = sizeOf(ID(6))
    chat.fromView({ type: "launch_claude", channelId: "a", resume: ID(6), permissionMode: "bypassPermissions" })
    await settled()
    assert.deepEqual(statuses(), ["plan"])
    const config = { models: [{ value: "opus", resolvedModel: "claude-opus-5-5", supportsEffort: true, supportedEffortLevels: ["low"] }] }
    chat.fromExtension({ type: "from-extension", message: { type: "response", requestId: "s", response: { type: "get_claude_state_response", config } } })
    await settled()
    assert.deepEqual(statuses(), ["plan", "plan", true])
    assert.deepEqual(shown.find(({ requestId }) => requestId === "s").response.config.models.map(({ value, displayName }) => [value, displayName]), [["opus", undefined], [own.model, "Opus"]])
    request("g", { type: "get_applied_settings" })
    await settled()
    assert.deepEqual(shown.at(-1).response.applied, { model: own.model, effort: "medium" })
    assert.deepEqual(sent.filter(({ type }) => type === "launch_claude"), [])
    request("m", { type: "set_model", model: { value: "haiku" } })
    request("e", { type: "apply_settings", settings: { effortLevel: "low" } })
    request("p", { type: "set_permission_mode", mode: "bypassPermissions", userInitiated: true })
    assert.equal(sent.find(({ type }) => type === "launch_claude").permissionMode, "plan")
    const answers = { m: { type: "set_model_response", applied: { model: "claude-haiku-5-5" } }, e: { type: "error", error: "no" }, p: { type: "set_permission_mode_response", success: false } }
    for (const [requestId, response] of Object.entries(answers)) chat.fromExtension({ type: "from-extension", message: { type: "response", requestId, response } })
    assert.deepEqual(chosen, [[ID(6), "model", "claude-haiku-5-5"]])
})
