import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import { homedir, userInfo } from "node:os"
import { dirname, join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { test } from "node:test"
import { at, ENVIRONMENT, ID, put } from "./world.js"

put("home/locks/gate")
const { startSession } = await import("../server/gate.js"), { editorFile, forChats, homeDoubt, isInstalledCode, testDoubt } = await import("../server/test-home.js")
const { startUnit } = await import("../panel/unit.js"), { applySettings } = await import("../server/sessions.js")
const OWNER = userInfo().homedir, OWN = join(OWNER, ".claude"), INSTALLED = join(OWNER, ".local/share/agent-shop"), CODE = join(import.meta.dirname, "..")
const folder = CLAUDE_CONFIG_DIR => ({ ...ENVIRONMENT, CLAUDE_CONFIG_DIR }), address = ANTHROPIC_BASE_URL => ({ ...ENVIRONMENT, ANTHROPIC_BASE_URL })
const start = environment => startSession({ id: ID(1), folder: at(), model: "m", effort: "low", mode: "default", prompt: "x", resume: false, environment })
symlinkSync(OWN, at("link"))
symlinkSync(OWNER, at("home-link"))
for (const name of ["projects", "sessions"]) {
    mkdirSync(at(`linked/${name}-of`), { recursive: true })
    symlinkSync(OWN, at(`linked/${name}-of`, name))
}

// Nothing here is started in any of these: each is refused before.
test("a test starts nothing without a configuration folder of its own and an API on this machine, by whatever name they go", async () => {
    const folders = [undefined, "", " ", OWN, `${OWN}/`, `${OWN}/../.claude`, join(OWN, "projects"), at("link"), at("link/projects"), at("home-link/.claude"), `/proc/self/root${OWN}`, at("missing"), "~/.claude", "claude", "../claude", OWNER, dirname(OWNER), "/", at("home-link"), at("linked/projects-of"), at("linked/sessions-of")]
    const addresses = [undefined, "", "127.0.0.1", "https://api.anthropic.com", "https://127.0.0.1.example.com", "http://0.0.0.0:1"]
    assert.equal(testDoubt(ENVIRONMENT), null)
    for (const environment of [{}, ...folders.map(folder), ...addresses.map(address)]) {
        assert.match(testDoubt(environment) ?? `passes: ${JSON.stringify(environment)}`, /must name a CLAUDE_CONFIG_DIR of its own/)
        await assert.rejects(start(environment), /^Error: Nothing is started: /)
        applySettings({ environment })
        assert.match(await startUnit(at(), "k", "x"), /isn't started: /)
    }
})

test("a folder that becomes the owner's after a good start is refused at the next one", async () => {
    mkdirSync(at("good"))
    symlinkSync(at("good"), at("changing"))
    assert.equal(testDoubt(folder(at("changing"))), null)
    rmSync(at("changing"))
    symlinkSync(OWN, at("changing"))
    await assert.rejects(start(folder(at("changing"))), /Nothing is started/)
})

test("nothing of it holds for the installed service", () => {
    for (const environment of [{}, folder(OWN), address("https://api.anthropic.com")]) for (const home of [INSTALLED, `${INSTALLED}/`]) assert.equal(testDoubt(environment, home, true), null)
    assert.deepEqual(forChats(ENVIRONMENT, INSTALLED), {})
    const file = join(OWNER, ".config/VSCodium/User/settings.json")
    assert.equal(editorFile(file, INSTALLED), file)
})

test("only the installed code runs on the installed home, whatever its settings say", () => {
    const APP = join(INSTALLED, "app"), copy = at("copy/app")
    for (const home of [INSTALLED, `${INSTALLED}/`, `${INSTALLED}/../agent-shop`]) {
        assert.match(homeDoubt(home), /isn't its code\. A test needs an AGENT_SHOP_HOME of its own\./)
        assert.match(testDoubt(ENVIRONMENT, home), /isn't its code/)
        assert.equal(homeDoubt(home, true), null)
    }
    assert.equal(homeDoubt(), null)
    // Also in the moment in which an update has taken the folder away.
    assert.deepEqual([APP, copy, CODE, at("missing")].map(isInstalledCode), [true, false, false, false])
})

test("the chats of a test get both, and a missing one never takes a value away", () => {
    assert.deepEqual([forChats({ ...ENVIRONMENT, OTHER: "x" }), forChats({}), forChats(folder(undefined))], [ENVIRONMENT, {}, { ANTHROPIC_BASE_URL: ENVIRONMENT.ANTHROPIC_BASE_URL }])
})

test("a test doesn't read the settings of the owner's VSCodium, but its own", () => {
    const file = join(OWNER, ".config/VSCodium/User/settings.json")
    put("own.json")
    assert.equal(editorFile(at("own.json")), at("own.json"))
    for (const name of [file, at("home-link/.config/VSCodium/User/settings.json")]) assert.equal(editorFile(name), at("home/no-editor-settings.json"))
})

test("a chat's program isn't started either when its environment isn't a test's", () => {
    const run = environment => spawnSync(join(CODE, "panel/start"), ["/bin/echo", "plugin", "list"], { encoding: "utf8", env: { ...process.env, ...environment } })
    assert.equal(run({}).stdout, "plugin list\n")
    for (const environment of [{ CLAUDE_CONFIG_DIR: at("link") }, { ANTHROPIC_BASE_URL: "https://api.anthropic.com" }]) assert.deepEqual([run(environment).status, run(environment).stdout], [1, ""])
})

const service = (settings, environment = {}) => {
    put("home/settings.json", JSON.stringify(settings))
    return [process.execPath, ["server/main.js"], { cwd: CODE, encoding: "utf8", timeout: 10_000, env: { ...process.env, AGENT_SHOP_PORT: "4766", ...environment } }]
}
test("its service ends before it serves anything, also when it shows other sessions than those of its settings", () => {
    for (const name of ["other/sessions", "other/projects"]) mkdirSync(at(name), { recursive: true })
    for (const [settings, environment, words] of [[{ buttons: true }, {}, /must name/], [{ environment: null }, {}, /must name/], [{ environment: address("https://api.anthropic.com") }, {}, /must name/],
        [{ environment: ENVIRONMENT }, { CLAUDE_CONFIG_DIR: at("other") }, /must itself run with/], [{ environment: ENVIRONMENT }, { CLAUDE_CONFIG_DIR: at("link") }, /must itself run with/]]) {
        const { status, stdout, stderr } = spawnSync(...service(settings, environment))
        assert.deepEqual([status, stdout], [1, ""], stderr)
        assert.match(stderr, words)
    }
})

// With a made-up owner, whose home the installed service would have: should it ever not be refused, nothing of the real one is touched.
test("without an AGENT_SHOP_HOME it ends before it has read or written anything", () => {
    const owner = at("owner"), home = join(owner, ".local/share/agent-shop"), { AGENT_SHOP_HOME: _, ...rest } = process.env
    put("as-owner.mjs", `import os from "node:os"\nimport { syncBuiltinESMExports } from "node:module"\nconst info = os.userInfo()\nos.userInfo = () => ({ ...info, homedir: ${JSON.stringify(owner)} })\nsyncBuiltinESMExports()\n`)
    mkdirSync(home, { recursive: true })
    const run = code => spawnSync(process.execPath, ["--import", at("as-owner.mjs"), "server/main.js"], { cwd: code, encoding: "utf8", timeout: 3000, env: { ...rest, HOME: owner, AGENT_SHOP_PORT: "4766" } })
    const { status, stdout, stderr } = run(CODE)
    assert.deepEqual([status, stdout, readdirSync(home)], [1, "", []], stderr)
    assert.ok(stderr.startsWith(`agent-shop doesn't run: ${home} is the home of the installed service, and ${CODE} isn't its code.`), stderr)
    // The same code in the installed one's place runs, although its settings name nothing.
    for (const name of ["server", "panel", "page", "package.json"]) cpSync(join(CODE, name), join(home, "app", name), { recursive: true })
    assert.match(run(join(home, "app")).stdout, /^agent-shop: http:/)
})

test("it ends when its settings lose them while it runs", async () => {
    const child = spawn(...service({ environment: ENVIRONMENT })), over = new Promise(resolve => child.once("exit", resolve))
    await new Promise(resolve => child.stdout.once("data", resolve))
    put("home/settings.json", JSON.stringify({ buttons: true }))
    assert.equal(await Promise.race([over, wait(5000, "runs on")]), 1)
})
