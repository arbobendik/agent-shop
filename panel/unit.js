// Starts a folder's background process as a unit of its own: neither the service's limits nor its restart reach it.
import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, watch } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { answers } from "./address.js"
import { fingerprint } from "./code.js"
import { SHOP_HOME } from "../server/config.js"
import { environment } from "../server/sessions.js"
import { editorFile, forChats, testDoubt } from "../server/test-home.js"

const EDITOR_SETTINGS = process.env.AGENT_SHOP_EDITOR_SETTINGS ?? join(homedir(), ".config", "VSCodium", "User", "settings.json")
export const SOCKETS = join(SHOP_HOME, "panel", "sockets")
const LONGEST_START = 20_000
export const CODE = fingerprint()
const PASSED_ON = ["AGENT_SHOP_HOME", "CLAUDE_CONFIG_DIR"]

// null once it listens on the socket named key, otherwise the reason why it doesn't.
export function startUnit(folder, key, extension) {
    const socketFile = join(SOCKETS, key)
    const details = { folder, key, extension, home: SHOP_HOME, editorSettings: editorFile(EDITOR_SETTINGS), socketFile, code: CODE }
    const unit = `agent-shop-panel-${key}-${randomBytes(3).toString("hex")}`
    const given = { ...Object.fromEntries(PASSED_ON.map(name => [name, process.env[name]])), ...forChats(environment) }
    const doubt = testDoubt(environment)
    if (doubt) return Promise.resolve(`The background process of ${folder} isn't started: ${doubt}`)
    const settings = Object.entries(given).filter(([, value]) => value).map(([name, value]) => `--setenv=${name}=${value}`)
    const how = [
        "--user",
        "--quiet",
        "--collect",
        "--expand-environment=no",
        `--unit=${unit}`,
        // Whatever was started in here outlives this process.
        "--property=KillMode=process",
        "--property=OOMPolicy=continue",
        "--slice=agents.slice",
        `--working-directory=${folder}`,
    ]
    const command = [process.execPath, join(import.meta.dirname, "host.js"), JSON.stringify(details)]
    return new Promise(resolve => {
        const end = reason => {
            watcher.close()
            clearTimeout(timer)
            resolve(reason)
        }
        // Its socket appears once it listens.
        const watcher = watch(SOCKETS, (_, name) => name === key && existsSync(socketFile) && end(null))
        const timer = setTimeout(() => {
            execFile("systemctl", ["--user", "stop", unit])
            end(`The background process of ${folder} didn't start; see journalctl --user -u ${unit}.`)
        }, LONGEST_START)
        // One may be there by now, begun for a service before this one.
        const isThere = existsSync(socketFile) ? answers(socketFile) : Promise.resolve(false)
        isThere.then(there => {
            if (there) return end(null)
            execFile(
                "systemd-run",
                [...how, ...settings, "--", ...command],
                error => error && end(`The background process of ${folder} can't start: ${error.message}`),
            )
        })
    })
}
