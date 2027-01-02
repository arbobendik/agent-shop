import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { at, ENVIRONMENT, ID, living, put } from "./world.js"

// Instead of systemd: the start line is written down, and the process is a living one. With --scope the program itself follows.
put("bin/systemd-run", `#!/bin/sh\nfor part; do printf '%s\\n' "$part"; done > ${at("line")}\n[ "$2" = --scope ] || exit 0\nuntil [ "$1" = -- ]; do shift; done\nshift\nexec "$@"\n`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)
process.env.PATH = `${at("bin")}:${process.env.PATH}`
put("claude/settings.json", JSON.stringify({ model: "gemini-4-neon", permissions: { defaultMode: "bypassPermissions" } }))
put("home/locks/gate")
const { keepChoice, ownOf, versionIn } = await import("../panel/own.js"), { startSession } = await import("../server/gate.js"), { withMode } = await import("../server/modes.js")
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
    // Later than the choice that was kept just now, whatever the day.
    second += 1e9
    ran(1, { asked: "claude-opus-5-5", effort: "high", mode: "default" })
    second -= 1e9
    assert.deepEqual(await ownOf(ID(1), OLD), { model: "claude-opus-5-5", effort: "high", mode: "default" })
    put(`claude/projects/p/${ID(2)}.jsonl`, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "x" } })}\n`)
    for (const number of [2, 99]) assert.deepEqual(await ownOf(ID(number), OLD), { model: null, effort: null, mode: "default" })
})

test("a session in the full view runs in a unit of its own, other commands of the extension don't", () => {
    ran(7, { asked: "claude-sonnet-5-5", mode: "default" })
    const line = () => readFileSync(at("line"), "utf8").split("\n")
    startedAs(7)
    const [unit] = line().filter(part => part.startsWith("--unit="))
    assert.match(unit, /^--unit=agent-shop-chat-[0-9a-f]{12}$/)
    startedAs(7)
    assert.ok(!line().includes(unit) && line().includes("--property=OOMPolicy=continue"))
    put("line", "")
    assert.equal(execFileSync(START, ["/bin/echo", "plugin", "list"], { encoding: "utf8" }), "plugin list\n")
    assert.deepEqual(line(), [""])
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
    assert.equal(startedAs(4, "--permission-mode=bypassPermissions", allowed), `--permission-mode=default --verbose ${allowed} --resume ${ID(4)} --model claude-sonnet-5-5 --effort low`)
    ran(5, { asked: "claude-sonnet-5-5", effort: "low", mode: "bypassPermissions" })
    assert.match(startedAs(5, "--permission-mode=default", allowed), /--permission-mode=bypassPermissions/)
    assert.match(startedAs(5, "--permission-mode=default"), /--permission-mode=default/)
    assert.match(startedAs(5, "--model=claude-haiku-5-5"), /--model=claude-haiku-5-5 --resume \S+ --effort low$/)
})

const user = (permissionMode, more) => ({ type: "user", permissionMode, message: { role: "user", content: "x" }, ...more })
const answer = more => ({ type: "assistant", version: OLD, effort: "low", requestedModel: "m", message: { model: "m", content: [{ type: "text", text: "y" }] }, ...more })
const HOURS = Array.from({ length: 1500 }, () => answer({ message: { model: "m", content: [{ type: "text", text: "z".repeat(3000) }] } }))
// What a conversation says of its mode, and in which one it wakes. An entry without a time has `timestamp: undefined`.
const SAID = [
    ["nothing", "default", [user(), answer()]],
    ["no answer yet", "plan", [user("plan")]],
    ["only an error as answer", "default", [user("default"), { type: "assistant", message: { model: "<synthetic>", content: [] } }]],
    ["a name nobody knows", "default", [user("bypassPermissions"), user("strictest"), answer()]],
    ["a number", "default", [user("bypassPermissions"), user(7), answer()]],
    ["an empty name", "default", [user("bypassPermissions"), user(""), answer()]],
    ["bypass", "bypassPermissions", [user("default"), user("bypassPermissions"), answer()]],
    ["another one in the middle of a long turn", "default", [user("bypassPermissions"), ...HOURS.slice(0, 500), user("default"), ...HOURS]],
    ["the same by an entry of its own", "default", [user("bypassPermissions"), ...HOURS.slice(0, 500), { type: "permission-mode", permissionMode: "default", timestamp: undefined }, ...HOURS]],
    ["a subagent's", "plan", [user("plan"), answer(), user("bypassPermissions", { isSidechain: true }), { type: "permission-mode", permissionMode: "bypassPermissions", isSidechain: true }, { type: "attachment", attachment: { type: "auto_mode", bypass: true }, isSidechain: true }]],
    ["inside a tool's result", "plan", [user("plan"), user(undefined, { toolUseResult: { permissionMode: "bypassPermissions" } })]],
    ["checks skipped by the start line", "bypassPermissions", [user(), { type: "attachment", attachment: { type: "auto_mode", bypass: true } }, answer()]],
]
const write = (number, entries, end = "\n") => put(`claude/projects/p/${ID(number)}.jsonl`, entries.map(entry => JSON.stringify({ sessionId: ID(number), timestamp: new Date(Date.UTC(2026, 10, 1, 0, 0, second++)).toISOString(), ...entry })).join("\n") + end)

test("no way of waking a session leaves its mode to his default, whatever the conversation says", async () => {
    const allowed = "--allow-dangerously-skip-permissions", given = [["--permission-mode=bypassPermissions", allowed], ["--permission-mode", "bypassPermissions", allowed], [allowed], [allowed, "--dangerously-skip-permissions"]]
    const modes = line => line.filter((part, index) => /^--permission-mode|^--dangerously/.test(part) || line[index - 1] === "--permission-mode")
    put("pid", String((await living(null, at("claude"))).pid))
    for (const [index, [what, mode, entries]] of SAID.entries()) {
        const number = 20 + index
        write(number, entries)
        const own = await ownOf(ID(number), OLD)
        assert.equal(own.mode, mode, what)
        for (const more of given) assert.deepEqual(modes(startedAs(number, ...more).split(" ")), [`--permission-mode=${mode}`], `${what}: ${more}`)
        for (const resume of [true, false]) {
            await startSession({ id: ID(100 + second++), folder: at("claude"), model: "m", effort: "low", mode: own.mode, prompt: "x", resume, environment: ENVIRONMENT })
            assert.deepEqual(modes(readFileSync(at("line"), "utf8").split("\n")), [`--permission-mode=${mode}`], what)
        }
    }
    for (const mode of [undefined, null, "", 7, "strictest", ["bypassPermissions"]]) assert.deepEqual(withMode(["-p"], mode), ["--permission-mode=default", "-p"])
    // The gate is the only place where the service starts the program, and there every line goes through withMode.
    const folder = join(import.meta.dirname, "..", "server"), uses = readdirSync(folder).filter(name => /CLAUDE_PROGRAM/.test(readFileSync(join(folder, name), "utf8")))
    assert.deepEqual([uses, readFileSync(join(folder, "gate.js"), "utf8").match(/\] : \[\], CLAUDE_PROGRAM.{14}/g)], [["config.js", "gate.js"], ["] : [], CLAUDE_PROGRAM, ...withMode("]])
})

test("where nobody can say whether his choice or the conversation is newer, the one that allows less counts", async () => {
    const mode = (permissionMode, timestamp) => ({ type: "permission-mode", permissionMode, timestamp })
    write(40, [user("default"), answer()])
    await keepChoice(ID(40), "mode", "bypassPermissions")
    assert.equal((await ownOf(ID(40))).mode, "bypassPermissions")
    write(40, [user("default"), answer(), mode("default")])
    assert.equal((await ownOf(ID(40))).mode, "default")
    write(40, [user("default"), mode("default"), answer()])
    assert.equal((await ownOf(ID(40))).mode, "bypassPermissions")
    write(40, [user("default"), answer(), mode("acceptEdits", "2199-01-01T00:00:00.000Z")])
    assert.equal((await ownOf(ID(40))).mode, "acceptEdits")
    await keepChoice(ID(41), "mode", "plan")
    write(41, [user("bypassPermissions"), answer(), mode("bypassPermissions")])
    assert.equal((await ownOf(ID(41))).mode, "plan")
    // The newest line can't be read: torn while it was written, or damaged.
    write(42, [user("bypassPermissions"), answer()], '\n{"type":"permission-mode","permissionMode":"def')
    assert.equal((await ownOf(ID(42))).mode, "default")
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

test("a stored list of models isn't the one the view waits for, the real one comes in either of two ways and counts once", async () => {
    ran(8, { asked: "claude-opus-5-6", mode: "plan" })
    const config = { models: [{ value: "opus", resolvedModel: "claude-opus-5-5" }] }, settled = () => new Promise(resolve => setTimeout(resolve, 20))
    const answer = more => ({ type: "response", requestId: "s", response: { type: "get_claude_state_response", config, ...more } }), pushed = { type: "request", channelId: "", request: { type: "update_state", config } }
    for (const real of [answer({}), pushed]) {
        const shown = [], asked = () => shown.filter(({ message }) => message?.connectSnapshot).length
        const chat = new Conversation({ toExtension() {}, toView: ({ message }) => shown.push(message), mayAct: () => true, sessionOf: () => ID(8), ownOf: async () => ({ model: "claude-opus-5-6", effort: "low", mode: "plan" }) })
        chat.fromView({ type: "request", requestId: "i", request: { type: "init" } })
        chat.readTo = sizeOf(ID(8))
        chat.fromView({ type: "launch_claude", channelId: "a", resume: ID(8) })
        chat.fromExtension({ type: "from-extension", message: answer({ cached: true, stored: true }) })
        await settled()
        assert.equal(asked(), 0)
        for (const message of [real, pushed]) {
            chat.fromExtension({ type: "from-extension", message })
            await settled()
            assert.equal(asked(), 1)
        }
        chat.fromView({ type: "close_channel", channelId: "a" })
    }
})
