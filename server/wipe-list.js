// Everything on this disk that belongs to one session, and what stays. Reading only.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { lstat, readdir, readFile, realpath } from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { dirname, join, normalize } from "node:path"
import { promisify } from "node:util"
import { BACKGROUNDS } from "./backgrounds.js"
import { CLAUDE_HOME, SHOP_HOME } from "./config.js"
import { proveGone } from "./gone.js"
import { HIERARCHY_FILE } from "./hierarchy.js"
import { HISTORY, historyOf } from "./history.js"
import { asideFrom, placesOf } from "./moved.js"
import { neighbours } from "./neighbours.js"
import { managerAs } from "./notices.js"
import { folderDoubt } from "./own-folder.js"
import { argumentsOf, childrenOf, startedWith, startOf } from "./processes.js"
import { REGISTRY, readHolders } from "./registry.js"
import { Refusal, sendJson } from "./requests.js"
import { everything, transcriptOf } from "./sessions.js"
import { isNamed, STARTERS_FILE } from "./starters.js"
import { sweep } from "./sweep.js"
import { parse } from "./tail.js"

const PROJECTS = join(CLAUDE_HOME, "projects")
export const TEMPORARY = process.env.AGENT_SHOP_TMP ?? `/tmp/claude-${userInfo().uid}`
const SERVER_LOGS = process.env.AGENT_SHOP_CACHE ?? join(homedir(), ".cache/claude-cli-nodejs")
const EDITOR_STATE = join(homedir(), ".config/VSCodium/User/workspaceStorage")
const run = promisify(execFile)

// The names in a folder. One that can't be listed is named among what stays.
const list = (folder, keep) => readdir(folder).then(names => names, ({ code }) => {
    if (!["ENOENT", "ENOTDIR"].includes(code)) keep.push({ path: folder, reason: `It can't be listed (${code}), so what it has of this session isn't known.` })
    return []
})
const read = file => readFile(file, "utf8").then(text => text, () => "")
const readJson = async file => parse(await read(file)).then(value => value, () => null)

// The registry entry and key of processes that are over or about to be ended.
async function registryFiles(id, pid, keep) {
    const names = await list(REGISTRY, keep), files = []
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
    for (const project of projects) for (const server of await list(join(SERVER_LOGS, project), keep))
        for (const name of await list(join(SERVER_LOGS, project, server), keep)) {
            const path = join(SERVER_LOGS, project, server, name)
            const ids = new Set([...(await read(path)).matchAll(/"sessionId":"([^"]*)"/g)].map(match => match[1]))
            if (ids.has(id) && ids.size === 1) found.push(path)
            else if (ids.has(id)) keep.push({ path, reason: "It has lines of other sessions, too." })
        }
    return found
}

// {paths: what git tracks in the folder's .agent} or {unknown: why nobody can say}. Without any .git above it is nothing;
// asking git instead wouldn't do, because it says "not a git repository" of a damaged one, too, or answers for a sound one
// further up.
async function trackedIn(folder) {
    const above = [folder]
    while (dirname(above.at(-1)) !== above.at(-1)) above.push(dirname(above.at(-1)))
    const found = await Promise.all(above.map(path => lstat(join(path, ".git")).then(() => true, ({ code }) => !["ENOENT", "ENOTDIR"].includes(code))))
    const nearest = above[found.indexOf(true)]
    if (!nearest) return { paths: new Set() }
    const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")))
    // Its settings could name a program that git starts to look for changes.
    const git = async (...more) => (await run("git", ["-C", folder, "-c", "core.fsmonitor=false", ...more], { maxBuffer: 1 << 28, env: environment })).stdout
    const ask = async () => {
        const top = (await git("rev-parse", "--show-toplevel")).replace(/\n$/, "")
        if (top !== await realpath(nearest)) throw new Error(`the repository in ${nearest} is damaged or belongs to another folder.`)
        return (await git("ls-files", "-z", "--", ".agent")).split("\0").filter(Boolean)
    }
    return ask().then(names => ({ paths: new Set(names.map(name => join(folder, name))) }),
        ({ stderr, message }) => ({ unknown: `Git doesn't say what it tracks here: ${(stderr || message).trim().split("\n")[0]}` }))
}

// The rules for a folder .agent: checkouts and what git tracks stay, and the folder itself if it is a link.
// Of a successor, who started in the same folder, stays what was made or changed since then.
export const FROM_SUCCESSOR = "It is from after the new session's start."
export const FOR_SUCCESSOR = "Its successor goes on working there."
export async function agentRules(folder, successor = null) {
    const { paths, unknown } = await trackedIn(folder)
    return { opens: true, keepOwnLink: true, keepCheckouts: true, keep: (path, stat) => unknown ?? (paths.has(path) ? "Git tracks it."
        // Not every file system says when a folder was made; the time of its last change is never earlier.
        : successor && (stat.isDirectory() && stat.birthtimeMs || stat.ctimeMs) > successor.since ? FROM_SUCCESSOR : null) }
}

export async function sendWipeList(request, response, [, id]) {
    const answer = await wipeList(id)
    if (!answer) throw new Refusal(404, "This session isn't known.")
    sendJson(response, 200, answer)
}

export const projectsOf = async (id, keep) => {
    const found = []
    for (const project of await list(PROJECTS, keep)) if ((await list(join(PROJECTS, project), keep)).some(name => name === id || name === `${id}.jsonl`)) found.push(project)
    return [...new Set([...found, ...(await asideFrom(id)).map(({ project }) => project)])]
}

// What lies there now: {found: [{path, kind, bytes, links}], keep: [{path, reason}], ended}. projects: folders in
// ~/.claude/projects that had files of the session; they give the names of its temporary folders and logs. former: the ended
// sessions of the same folder he has seen in a list; with somebody else among them now the .agent folder stays.
// successor: {id, since, keepsAgent: the .agent folder is its own now}. among: see neighbours.js.
export async function belongings({ id, folder, pid = null, projects, former = null, successor = null, among = {} }) {
    const keep = [], found = []
    const { lines, shared } = await historyOf(id, HISTORY, among.gone), pasted = await list(join(CLAUDE_HOME, "paste-cache"), keep)
    const own = new Set(lines.flatMap(({ pasted }) => pasted).filter(name => !shared.has(name)))
    // The transcripts go last: as long as one is there, the session is seen.
    const paths = [
        join(CLAUDE_HOME, "file-history", id), join(CLAUDE_HOME, "session-env", id), ...await registryFiles(id, pid, keep),
        ...await serverLogs(id, projects, keep), ...pasted.filter(name => own.has(name.split(".")[0])).map(name => join(CLAUDE_HOME, "paste-cache", name)),
        ...["html", "json"].map(kind => join(BACKGROUNDS, `${id}.${kind}`)), ...["log", "prompt", "wrapped"].map(kind => join(SHOP_HOME, "starts", `${id}.${kind}`)), ...["kept", "panel/chosen"].map(place => join(SHOP_HOME, place, `${id}.json`)),
        ...projects.flatMap(project => [join(TEMPORARY, project, id), join(PROJECTS, project, id)]),
    ]
    const agent = folder && join(folder, ".agent"), inAgent = agent && !successor?.keepsAgent && await sweep(agent, await agentRules(folder, successor))
    if (agent && successor?.keepsAgent) keep.push({ path: agent, reason: FOR_SUCCESSOR })
    const others = inAgent ? await neighbours(id, folder, pid, successor, among) : { reason: null, ended: [] }, { ended } = others
    const unseen = former && ended.find(({ id }) => !former.includes(id))
    const reason = others.reason ?? (unseen ? `${unseen.name} worked in this folder, too, which the list didn't say.` : null)
    if (inAgent && reason) keep.push({ path: agent, reason, ...others.isLater && { isLater: true } })
    if (inAgent && !reason) keep.push(...inAgent.kept)
    if (inAgent?.entries && !reason) found.push({ path: agent, kind: "agent", bytes: inAgent.bytes, links: inAgent.links, ...others.before.length && { withOthers: others.before } })
    if (lines.length) found.push({ path: HISTORY, kind: "lines", lines: lines.length, bytes: lines.reduce((sum, { length }) => sum + length, 0) })
    if (Object.hasOwn((await readJson(HIERARCHY_FILE))?.parents ?? {}, id)) found.push({ path: HIERARCHY_FILE, kind: "entry", bytes: 0 })
    if (isNamed(id, among.gone)) found.push({ path: STARTERS_FILE, kind: "entry", bytes: 0 })
    for (const path of [...paths, ...projects.map(project => join(PROJECTS, project, `${id}.jsonl`)), ...placesOf(id)]) {
        const there = await sweep(path)
        if (there?.entries) found.push({ path, kind: "own", bytes: there.bytes, links: there.links })
        keep.push(...there?.kept ?? [])
    }
    return { found, keep, ended }
}

// Why nothing of a session can be listed, or null.
export const listDoubt = async (id, folder) => (await folderDoubt(id, folder, await projectsOf(id, [])))?.reason ?? null

// among: when it is one of several, see neighbours.js.
export async function wipeList(id, successor = null, among = {}) {
    const { sessions } = everything(), session = sessions.find(session => session.id === id)
    if (!session) return null
    // Its container is gone, and this is all that is left of it.
    if (session.lost) await proveGone(id)
    const holder = (await readHolders()).findLast(holder => holder.id === id) ?? null, unread = [], projects = await projectsOf(id, unread)
    const doubt = await folderDoubt(id, session.folder, projects)
    if (doubt) throw new Refusal(409, `Nothing is listed or deleted: ${doubt.reason}`)
    const { found, keep, ended } = await belongings({ id, folder: session.folder, pid: holder?.pid, projects, successor, among })
    keep.push(...unread)
    for (const project of projects) if ((await list(join(PROJECTS, project), keep)).includes("memory"))
        keep.push({ path: join(PROJECTS, project, "memory"), reason: "It belongs to the folder, not to one session." })
    if (transcriptOf(id)?.fromEditor && await lstat(EDITOR_STATE).then(() => true, ({ code }) => code !== "ENOENT")) keep.push({ path: EDITOR_STATE, reason: "VSCodium's own state may still name the session." })
    if (session.team) keep.push({ path: `Team list ${session.team}`, reason: "It belongs to the team; its line stays." })
    const helpers = holder ? await startedWith(holder.pid) : []
    const jobs = holder ? await Promise.all((await childrenOf(holder.pid)).filter(pid => !helpers.includes(pid)).map(async pid => ({ pid, command: (await argumentsOf(pid)).join(" ").slice(0, 200) }))) : []
    const manager = session.manager && managerAs(session.manager), people = sessions.filter(({ manager }) => manager === id)
    const answer = {
        id, name: session.name, folder: session.folder, process: holder && { pid: holder.pid, startedAt: holder.startedAt, start: holder.start }, jobs,
        manager, formerSessions: ended, people: people.map(({ id, name }) => ({ id, name })),
        delete: found, keep, projects,
    }
    // Sizes change all the time while a session runs; paths, reasons and the process are what he agrees to.
    const agreed = [answer.process?.pid, answer.process?.start, found.map(({ path, kind }) => [path, kind]).sort(), keep.map(({ path, reason, isLater }) => [path, isLater ? "later" : reason]).sort(), ended.map(({ id }) => id).sort()]
    return { ...answer, digest: createHash("sha256").update(JSON.stringify(agreed)).digest("hex") }
}

const NAME = "[^/]+", quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
// The few places a session's own records can lie in. Asked again directly before anything is deleted.
export function isOwnPlace(path, id) {
    const places = [
        [PROJECTS, NAME, `${id}(?:\\.jsonl)?`], [TEMPORARY, NAME, id], [CLAUDE_HOME, "(?:file-history|session-env)", id], [REGISTRY, "\\d+\\.(?:json|[0-9a-f]+\\.key)"],
        [CLAUDE_HOME, "paste-cache", NAME], [SERVER_LOGS, NAME, NAME, `${NAME}\\.jsonl`], [BACKGROUNDS, `${id}\\.(?:html|json)`], [SHOP_HOME, "starts", `${id}\\.(?:log|prompt|wrapped)`], [SHOP_HOME, "(?:kept|panel/chosen)", `${id}\\.json`], [SHOP_HOME, "moved", `${id}(?:\\.(?:own|owed|left|records))?`],
    ]
    return path === normalize(path) && places.some(([root, ...names]) => new RegExp(`^${quote(root)}/${names.join("/")}$`).test(path))
}
