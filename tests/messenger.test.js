import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmodSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { at, ENVIRONMENT, put } from "./world.js"

// Instead of systemd: the start line is written down, the messenger is a program that ends by itself, and its log says that it has sent.
const SENT = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "sent" }] } })
put("bin/systemd-run", `#!/bin/sh\nfor part; do case "$part" in --property=StandardOutput=truncate:*) echo '${SENT}' > "\${part#*truncate:}";; esac; printf '%s\\n' "$part"; done > ${at("line")}\n`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)
process.env.PATH = `${at("bin")}:${process.env.PATH}`
put("home/locks/gate")
const { sendThroughMessenger } = await import("../server/messenger.js"), { applySettings } = await import("../server/sessions.js")

test("the messenger runs with the settings' environment, and with its own message whatever that says", async () => {
    applySettings({ environment: { ...ENVIRONMENT, AGENT_SHOP_MESSAGE: "/another" } })
    put("pid", String(spawn("sleep", ["1"]).pid))
    assert.equal((await sendThroughMessenger("/x.sock", "hello", "s")).failed, false)
    const given = Object.fromEntries(readFileSync(at("line"), "utf8").split("\n").filter(part => part.startsWith("--setenv=")).map(part => part.match(/^--setenv=([^=]*)=(.*)$/).slice(1)))
    const { AGENT_SHOP_MESSAGE, ...rest } = given
    assert.deepEqual(rest, ENVIRONMENT)
    assert.ok(AGENT_SHOP_MESSAGE.startsWith(at("home")))
})
