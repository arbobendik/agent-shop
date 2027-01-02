// The whole service with another machine: the stand-in for the program that connects to it, and an agent-shop of a few lines as its container.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ENVIRONMENT, ID, put, root, session } from "./world.js"

const SECRET = "c".repeat(43), PANEL = "11111111-0000-4000-8000-000000000001", KEY = "22222222-0000-4000-8000-000000000002", JOB = "44444444-0000-4000-8000-000000000004"
const asked = [], streams = new Set(), is = (number, more) => ({ id: ID(number), name: `s${number}`, state: "idle", title: null, folder: "/w", lastActivity: 1, stateSince: 1, facts: {}, show: {}, ...more })
const ANSWERS = { "POST /api/panels": { panel: PANEL, url: "http://evil.example/" }, [`POST /api/sessions/${ID(1)}/say`]: { underway: KEY }, [`POST /api/sessions/${ID(1)}/copy`]: { job: ID(9) } }
const shop = createServer(async (request, response) => {
    const { method, url, headers } = request
    if (url === "/") return response.end(`<meta name="agent-shop-secret" content="${SECRET}">\n`)
    if (url === "/api/events") return streams.add(response) && response.write(`${JSON.stringify({ type: "sessions", sessions: [is(1, { job: { id: JOB, needs: "text" } }), is(2, { job: { id: ID(9), needs: "text" } })] })}\n`)
    let body = ""
    for await (const chunk of request) body += chunk
    asked.push({ what: `${method} ${url}`, body, headers })
    if (url.endsWith("/hang")) return
    if (url.endsWith("/slow")) await wait(400)
    response.writeHead(url.endsWith("/slow") ? 409 : 200, { "content-type": "text/html", "set-cookie": "a=b" }).end(JSON.stringify(ANSWERS[`${method} ${url}`] ?? { from: "there", body }))
}).listen(0, "127.0.0.1")
await new Promise(resolve => shop.once("listening", resolve))
const free = createServer().listen(0, "127.0.0.1")
await new Promise(resolve => free.once("listening", resolve))
const PORT = free.address().port
await new Promise(resolve => free.close(resolve))

session(9, at("work"))
put("home/hierarchy.json", "{}")
put("net", JSON.stringify({ containers: { a1: { port: shop.address().port } } }))
const settings = more => put("home/settings.json", JSON.stringify({ chat: true, buttons: true, environment: ENVIRONMENT, machines: { harbour: { connect: [process.execPath, join(import.meta.dirname, "connect.js"), at("net")] } }, ...more }))
settings()
const service = spawn(process.execPath, [join(import.meta.dirname, "../server/main.js")], { stdio: "ignore", env: { ...process.env, AGENT_SHOP_HOME: join(root, "home"), AGENT_SHOP_PORT: PORT } })
after(() => {
    service.kill("SIGKILL")
    shop.close()
    shop.closeAllConnections()
})
const until = async (test, ms = 8000) => {
    for (const end = Date.now() + ms; !await test() && Date.now() < end;) await wait(20)
    assert.ok(await test(), String(test))
}
const HERE = `http://127.0.0.1:${PORT}`
let secret = null
await until(async () => secret = (await fetch(HERE).then(answer => answer.text(), () => "")).match(/secret" content="([^"]+)/)?.[1])
const ask = async (method, path, body) => {
    const answer = await fetch(HERE + path, { method, headers: { "x-agent-shop-secret": secret, origin: HERE }, body: body && JSON.stringify(body) })
    return { status: answer.status, headers: answer.headers, ...await answer.json() }
}
const told = []
const events = await fetch(`${HERE}/api/events`, { headers: { "x-agent-shop-secret": secret } })
;(async () => {
    let rest = ""
    for await (const part of events.body.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + part).split("\n")
        rest = lines.pop()
        told.push(...lines.map(line => JSON.parse(line)))
    }
})().catch(() => {})
await until(() => told.some(event => (event.session ?? event.sessions?.find(({ machine }) => machine))?.machine))

test("a request goes to the container whose session it names, with that one's secret, and only the answer comes back", async () => {
    const answer = await ask("GET", `/api/sessions/${ID(1)}/transcript?before=3`), { what, headers } = asked.at(-1)
    assert.deepEqual([what, headers["x-agent-shop-secret"], headers.origin, answer.from], [`GET /api/sessions/${ID(1)}/transcript?before=3`, SECRET, undefined, "there"])
    assert.deepEqual([answer.headers.get("content-type"), answer.headers.get("set-cookie")], ["application/json", null])
    assert.equal((await ask("POST", `/api/sessions/${ID(1)}/message`, { kind: "ü" })).body, '{"kind":"ü"}')
})

test("what an answer or an event names goes there, too; one who is known here stays here", async () => {
    assert.match((await ask("POST", `/api/panels/${PANEL}/message`, { type: "draft" })).error, /isn't open any more/)
    const { url } = await ask("POST", "/api/panels", { folder: "/w", near: ID(1) })
    assert.match(url, new RegExp(`^http://a1-[0-9a-f]{6}\\.localhost:${PORT + 1}/panel/${PANEL}$`))
    assert.equal((await ask("POST", `/api/panels/${PANEL}/message`, { type: "draft" })).from, "there")
    await ask("POST", `/api/sessions/${ID(1)}/say`, { text: "x" })
    assert.equal((await ask("GET", `/api/outcomes/${KEY}`)).from, "there")
    assert.match((await ask("POST", `/api/sessions/${ID(1)}/copy`, {})).error, /gave an answer that can't be right/)
    streams.forEach(stream => stream.write(`${JSON.stringify({ type: "title", panel: PANEL, title: "x" })}\n${JSON.stringify({ type: "delivered", id: ID(9) })}\n${JSON.stringify({ type: "delivered", id: ID(1) })}\n`))
    await until(() => told.at(-1).type === "delivered")
    assert.deepEqual(told.slice(-2).map(({ type, id }) => [type, id]), [["title", undefined], ["delivered", ID(1)]])
})

test("a job that came with its session is known, one that names somebody else's id isn't there", async () => {
    assert.equal((await ask("POST", `/api/jobs/${JOB}/approve`, {})).from, "there")
    const jobs = told.flatMap(event => event.sessions ?? event.session ?? []).filter(({ machine }) => machine).map(({ name, job }) => [name, job?.id])
    assert.deepEqual(Object.fromEntries(jobs), { s1: JOB, s2: undefined })
})

test("what takes longer than a moment keeps no connection, and its answer comes on the stream", async () => {
    const begun = Date.now(), { status, underway } = await ask("POST", `/api/sessions/${ID(1)}/message?/slow`, { x: "y".repeat(3 << 19) })
    assert.deepEqual([status, typeof underway, Date.now() - begun < 390], [200, "string", true])
    await until(() => told.some(({ key }) => key === underway))
    const { answer } = told.find(({ key }) => key === underway)
    assert.deepEqual([answer.from, answer.isRefused, answer.body.length], ["there", true, (3 << 19) + 8])
})

test("a container opens only so many chats and files on the page", async () => {
    streams.forEach(stream => stream.write(`${JSON.stringify({ type: "opened", panel: PANEL, title: "x" })}\n`.repeat(200) + `${JSON.stringify({ type: "title", panel: PANEL, title: "after" })}\n`))
    await until(() => told.at(-1).title === "after")
    assert.equal(told.filter(({ type }) => type === "opened").length, 30)
})

test("its manager is set here, several at once must be of one place, and the switches of this service count", async () => {
    const before = asked.length
    assert.equal((await ask("POST", `/api/sessions/${ID(1)}/parent`, { manager: ID(9) })).status, 200)
    assert.match(readFileSync(at("home/hierarchy.json"), "utf8"), new RegExp(`"${ID(1)}": "${ID(9)}"`))
    assert.match((await ask("POST", "/api/batches/list", { kind: "wipe", ids: [ID(1), ID(9)] })).error, /aren't all on the same machine/)
    assert.equal((await ask("POST", "/api/panels", { folder: at("work"), near: ID(99) })).status, 404)
    settings({ chat: false })
    await until(async () => (await ask("POST", `/api/sessions/${ID(1)}/say`, { text: "x" })).status === 403)
    assert.equal(asked.slice(before).filter(({ what }) => !what.endsWith("/say")).length, 0)
    assert.equal((await ask("POST", "/api/batches/list", { kind: "wipe", ids: [ID(1)] })).from, "there")
})

test("while it is away a request is refused with a sentence, and one that was under way may have been done", async () => {
    settings()
    const { underway } = await ask("POST", `/api/sessions/${ID(1)}/message?/hang`, {})
    process.kill(Number(readFileSync(at("net.pid"), "utf8")), "SIGKILL")
    await until(() => told.some(({ key }) => key === underway))
    assert.deepEqual(told.find(({ key }) => key === underway).answer, { error: "harbour didn't answer.", maybe: true })
    assert.match((await ask("GET", `/api/sessions/${ID(1)}/transcript`)).error, /^(harbour can't be reached now|The agent-shop of a1 on harbour doesn't answer now)\.$/)
})
