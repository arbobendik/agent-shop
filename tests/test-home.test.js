import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { at, ENVIRONMENT, ID, put } from "./world.js"

put("home/locks/gate")
const { startSession } = await import("../server/gate.js"), { forChats, testDoubt } = await import("../server/test-home.js")
const OWN = join(userInfo().homedir, ".claude"), WRONG = [{}, { ...ENVIRONMENT, CLAUDE_CONFIG_DIR: undefined }, { ...ENVIRONMENT, CLAUDE_CONFIG_DIR: `${OWN}/` }, { ...ENVIRONMENT, ANTHROPIC_BASE_URL: undefined },
    { ...ENVIRONMENT, ANTHROPIC_BASE_URL: "https://api.anthropic.com" }, { ...ENVIRONMENT, ANTHROPIC_BASE_URL: "https://127.0.0.1.example.com" }]

test("only the installed service starts anything without a configuration and an API of its own", async () => {
    assert.equal(testDoubt(ENVIRONMENT), null)
    assert.equal(testDoubt({}, join(homedir(), ".local/share/agent-shop")), null)
    assert.deepEqual([forChats({ ...ENVIRONMENT, OTHER: "x" }), forChats(ENVIRONMENT, join(homedir(), ".local/share/agent-shop"))], [ENVIRONMENT, {}])
    for (const environment of WRONG) {
        assert.match(testDoubt(environment), /must name a CLAUDE_CONFIG_DIR of its own/)
        await assert.rejects(startSession({ id: ID(1), folder: at(), model: "m", effort: "low", mode: "default", prompt: "x", resume: false, environment }), /^Error: Nothing is started: /)
    }
})

test("a test's service without them ends before it serves anything", () => {
    for (const settings of [{ buttons: true }, { environment: WRONG[4] }]) {
        put("home/settings.json", JSON.stringify(settings))
        const { status, stdout, stderr } = spawnSync(process.execPath, ["server/main.js"], { cwd: join(import.meta.dirname, ".."), encoding: "utf8", timeout: 10_000, env: { ...process.env, AGENT_SHOP_PORT: "4766" } })
        assert.deepEqual([status, stdout], [1, ""], stderr)
        assert.match(stderr, /agent-shop doesn't start: .* must name a CLAUDE_CONFIG_DIR/)
    }
})
