// Everything on this disk that belongs to one session, and what stays. Reading only.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { BACKGROUNDS } from "./backgrounds.js"
import { CLAUDE_HOME, SHOP_HOME } from "./config.js"
import { HIERARCHY_FILE } from "./hierarchy.js"
import { HISTORY, historyOf } from "./history.js"
import { argumentsOf, childrenOf, startOf } from "./processes.js"
import { REGISTRY, readHolders } from "./registry.js"
import { Refusal, sendJson } from "./requests.js"
import { everything, transcriptOf } from "./sessions.js"
import { sweep } from "./sweep.js"
import { parse } from "./tail.js"

const PROJECTS = join(CLAUDE_HOME, "projects")
const TEMPORARY = process.env.AGENT_SHOP_TMP ?? `/tmp/claude-${userInfo().uid}`
const SERVER_LOGS = process.env.AGENT_SHOP_CACHE ?? join(homedir(), ".cache/claude-cli-nodejs")
const EDITOR_STATE = join(homedir(), ".config/VSCodium/User/workspaceStorage")
const run = promisify(execFile)

const list = folder => readdir(folder).then(names => names, error => ["ENOENT", "ENOTDIR"].includes(error.code) ? [] : Promise.reject(error))
const read = file => readFile(file, "utf8").then(text => text, () => "")
const readJson = async file => parse(await read(file)).then(value => value, () => null)

// The registry entry and key of processes that are over or about to be ended.
async function registryFiles(id, pid) {
    const names = await list(REGISTRY), files = []
    for (const name of names.filter(name => /^\d+\.json$/.test(name))) {
        const entry = await readJson(join(REGISTRY, name))
        const own = entry?.sessionId === id && (entry.pid === pid || await startOf(entry.pid) !== entry.procStart)
        if (own) files.push(...names.filter(other => other === name || other.startsWith(`${entry.pid}.`) && other.endsWith(".key")))
    }
    return files.map(name => join(REGISTRY, name))
}

// Logs of the tool servers: one file per process. One that names other sessions, too, stays.
async function serverLogs(id, projects, keep) {
    const found = []
    for (const project of projects) for (const server of await list(join(SERVER_LOGS, project)))
        for (const name of await list(join(SERVER_LOGS, project, server))) {
            const path = join(SERVER_LOGS, project, server, name)
            const ids = new Set([...(await read(path)).matchAll(/"sessionId":"([^"]*)"/g)].map(match => match[1]))
            if (ids.has(id) && ids.size === 1) found.push(path)
            else if (ids.has(id)) keep.push({ path, reason: "It has lines of other sessions, too." })
        }
    return found
}

// Why the .agent folder stays, or null. ended: the others that worked there before.
function neighbours(id, folder) {
    const others = everything().sessions.filter(other => other.id !== id && (other.folder === folder || other.folder?.startsWith(`${folder}/.agent/`)))
    const living = others.find(({ state }) => state !== "ended"), member = others.find(({ team }) => team)
    const reason = living ? `${living.name} is running in this folder.` : member ? `${member.name} of the team ${member.team} belongs to this folder.` : null
    return { reason, ended: reason ? [] : others.map(({ id, name, title }) => ({ id, name, title })) }
}

// The rules for a folder .agent: checkouts and what git tracks stay, and the folder itself if it is a link.
export async function agentRules(folder) {
    const tracked = await run("git", ["-C", folder, "ls-files", "-z", "--", ".agent"], { maxBuffer: 1 << 28 }).then(({ stdout }) => stdout, () => "")
    const paths = new Set(tracked.split("\0").filter(Boolean).map(name => join(folder, name)))
    return { keepOwnLink: true, keepCheckouts: true, keep: path => paths.has(path) ? "Git tracks it." : null }
}

export async function sendWipeList(request, response, [, id]) {
    const answer = await wipeList(id)
    if (!answer) throw new Refusal(404, "This session isn't known.")
    sendJson(response, 200, answer)
}

const projectsOf = async id => {
    const found = []
    for (const project of await list(PROJECTS)) if ((await list(join(PROJECTS, project))).some(name => name === id || name === `${id}.jsonl`)) found.push(project)
    return found
}
