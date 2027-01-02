// The whole service with another machine: the stand-in for the program that connects to it, and an agent-shop of a few lines as its container.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer, get } from "node:http"
import { join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { twoPorts } from "./ports.js"
import { at, ENVIRONMENT, ID, put, root, session } from "./world.js"

const SECRET = "c".repeat(43), PANEL = "11111111-0000-4000-8000-000000000001", KEY = "22222222-0000-4000-8000-000000000002", JOB = "44444444-0000-4000-8000-000000000004"
const asked = [], streams = new Set(), is = (number, more) => ({ id: ID(number), name: `s${number}`, state: "idle", title: null, folder: "/w", lastActivity: 1, stateSince: 1, facts: {}, show: {}, ...more })
let slow = 0 // how long its answers to what is shown take
const ANSWERS = { "POST /api/panels": { panel: PANEL, url: "http://evil.example/" }, [`POST /api/sessions/${ID(1)}/say`]: { underway: KEY }, [`POST /api/sessions/${ID(1)}/copy`]: { job: ID(9) } }
const shop = createServer(async (request, response) => {
    const { method, url, headers } = request
    if (url === "/") return response.end(`<meta name="agent-shop-secret" content="${SECRET}">\n`)
    if (url === "/api/events") return streams.add(response) && response.write(`${JSON.stringify({ type: "sessions", sessions: [is(1, { job: { id: JOB, needs: "text" } }), is(2, { job: { id: ID(9), needs: "text" } })], stream: 7 })}\n`)
    let body = ""
    for await (const chunk of request) body += chunk
    asked.push({ what: `${method} ${url}`, body, headers })
    if (url.endsWith("/hang")) return
    if (url.endsWith("/slow")) await wait(400)
    if (url.endsWith("/views")) await wait(slow)
    response.writeHead(url.endsWith("/slow") ? 409 : 200, { "content-type": "text/html", "set-cookie": "a=b" }).end(JSON.stringify(ANSWERS[`${method} ${url}`] ?? { from: "there", body }))
})
// Its frames, at the next port as everywhere.
const view = createServer((request, response) => {
    const { url, headers } = request, text = `${headers.host} ${url}`, [lacks, breaks] = ["1.0.1", "1.0.2"].map(version => url.includes(version))
    response.writeHead(200, { "content-type": "text/css", "set-cookie": "a=b", ...!lacks && { "content-length": text.length + (breaks ? 9 : 0) }, ...url === "/panel/x" && { "content-security-policy": "default-src 'none'; frame-ancestors *" } })
    if (breaks) response.write(text, () => response.destroy())
    else response.end(text)
})
const THERE = await twoPorts()
await Promise.all([[shop, THERE], [view, THERE + 1]].map(([server, port]) => new Promise(resolve => server.listen(port, "127.0.0.1", resolve))))
const PORT = await twoPorts()

session(9, at("work"))
put("home/hierarchy.json", "{}")
put("net", JSON.stringify({ containers: { a1: { port: shop.address().port } } }))
const settings = more => put("home/settings.json", JSON.stringify({ chat: true, buttons: true, environment: ENVIRONMENT, machines: { harbour: { connect: [process.execPath, join(import.meta.dirname, "connect.js"), at("net")] } }, ...more }))
settings()
const service = spawn(process.execPath, [join(import.meta.dirname, "../server/main.js")], { stdio: "ignore", env: { ...process.env, HOME: join(root, "desk"), AGENT_SHOP_HOME: join(root, "home"), AGENT_SHOP_PORT: PORT } })
after(() => {
    service.kill("SIGKILL")
    shop.close()
    shop.closeAllConnections()
    view.close()
    view.closeAllConnections()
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
// What a page hears that opens now.
async function page() {
    const told = [], ending = new AbortController(), events = await fetch(`${HERE}/api/events`, { headers: { "x-agent-shop-secret": secret }, signal: ending.signal })
    ;(async () => {
        let rest = ""
        for await (const part of events.body.pipeThrough(new TextDecoderStream())) {
            const lines = (rest + part).split("\n")
            rest = lines.pop()
            told.push(...lines.map(line => JSON.parse(line)))
        }
    })().catch(() => {})
    await until(() => told.length)
    return { told, close: () => ending.abort(), show: views => ask("POST", `/api/streams/${told[0].stream}/views`, views) }
}
const first = await page(), { told } = first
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

test("files of the extension come from here where its version is installed, and only they stay in the browser", async () => {
    const extension = version => `/extension/anthropic.claude-code-${version}-linux-x64/webview/index.js`, { frames } = told.flatMap(event => event.sessions ?? [event.session]).find(session => session?.id === ID(1))
    const frame = (host, path) => new Promise(resolve => get({ host: "127.0.0.1", port: PORT + 1, path, headers: { host: `${host}:${PORT + 1}` } }, async answer => {
        let text = ""
        await answer.forEach(chunk => text += chunk).catch(() => text = "broke off")
        resolve([answer.statusCode, /immutable/.test(answer.headers["cache-control"]), ["from here", "broke off"].includes(text) ? text : text.startsWith("127.0.0.1") ? "from there" : "", answer.headers["content-security-policy"] ?? ""])
    }).on("error", () => resolve([0, false, "broke off", ""]))), only = `frame-ancestors http://127.0.0.1:${PORT}`, there = `${frames}.localhost`
    put(`desk/.vscode-oss/extensions/${extension("2.0.0").split("/")[2]}/webview/index.js`, "from here")
    for (const host of ["127.0.0.1", there]) assert.deepEqual((await frame(host, extension("2.0.0"))).slice(0, 3), [200, true, "from here"])
    assert.equal((await frame(there, extension("2.0.0")))[3], only)
    assert.deepEqual(await frame(there, extension("1.0.0")), [200, true, "from there", only])
    assert.deepEqual(await frame(there, extension("1.0.1")), [200, false, "from there", only])
    assert.equal((await frame(there, extension("1.0.2")))[2], "broke off")
    assert.deepEqual((await frame("127.0.0.1", extension("1.0.0"))).slice(0, 2), [404, false])
    for (const path of ["/panel/x", "/panel-files/frame.js", "/extension/a.js", `${extension("1.0.0")}?x`, extension("1.0.0").replace("webview/", "webview/../"), extension("1.0.0").replace("webview", "other")]) assert.equal((await frame(there, path))[1], false, path)
    assert.deepEqual((await frame("127.0.0.1", "/panel-files/frame.js")).slice(0, 2), [200, false])
})

test("the frames of a container have a name of their own, and no other name is served", async () => {
    const frame = (host, path, headers) => new Promise(resolve => get({ host: "127.0.0.1", port: PORT + 1, path, headers: { host, ...headers } }, async answer => {
        let text = ""
        for await (const chunk of answer) text += chunk
        resolve({ status: answer.statusCode, rules: answer.headers["content-security-policy"], cookie: answer.headers["set-cookie"], type: answer.headers["content-type"], text })
    }))
    const { frames } = told.flatMap(event => event.sessions ?? [event.session]).find(session => session?.id === ID(1)), name = `${frames}.localhost:${PORT + 1}`, only = `frame-ancestors http://127.0.0.1:${PORT}`
    assert.deepEqual(await frame(name, "/panel/x"), { status: 200, rules: `default-src 'none';${only}`, cookie: undefined, type: "text/css", text: `127.0.0.1:${view.address().port} /panel/x` })
    assert.equal((await frame(name, "/extension/a.css")).rules, only)
    assert.equal((await frame(name, "/sw.js", { "service-worker": "script" })).status, 403)
    for (const host of [`a2-000000.localhost:${PORT + 1}`, `localhost:${PORT + 1}`, `x.${name}`, `${frames}.localhost:${PORT}`]) assert.equal((await frame(host, "/panel/x")).status, 403)
})

test("a container hears once what all pages show of it, and each page hears only of what it shows", async () => {
    const say = event => streams.forEach(stream => stream.write(`${JSON.stringify(event)}\n`)), views = () => asked.filter(({ what }) => what === "POST /api/streams/7/views").map(({ body }) => JSON.parse(body))
    const second = await page(), name = path => `${ID(1)}:${path}`, FILE = "33333333-0000-4000-8000-000000000003", of = ({ told }, type) => told.filter(event => event.type === type)
    await first.show({ sessions: [ID(1), ID(9)], files: [name("/w/a.png"), at("net")] })
    await until(() => views().length === 1)
    say({ type: "file", path: "/w/a.png", id: FILE, edits: true, program: "GIMP", frames: "evil" })
    await until(() => of(first, "file").some(({ id }) => id === FILE))
    await second.show({ sessions: [], files: [name("/w/a.png"), name("~/b.txt"), `${ID(98)}:/x`] })
    await until(() => views().length === 2 && of(second, "file").length === 2)
    assert.deepEqual(views(), [{ sessions: [ID(1)], files: ["/w/a.png"] }, { sessions: [ID(1)], files: ["/w/a.png", "~/b.txt"] }])
    for (const { told } of [first, second]) assert.deepEqual(of({ told }, "file").find(({ id }) => id === FILE), { type: "file", path: name("/w/a.png"), id: FILE, edits: false, frames: told.flatMap(event => event.sessions ?? []).find(({ id }) => id === ID(1))?.frames ?? told.find(({ session }) => session?.id === ID(1)).session.frames })
    assert.match(of(second, "file").find(({ path }) => path === `${ID(98)}:/x`).error, /isn't known now/)
    assert.equal((await ask("GET", `/api/files/${FILE}/text`)).from, "there")
    assert.match((await ask("POST", `/api/files/${FILE}/open`, { version: 1 })).error, /No program is opened for a file on another machine/)
    say({ type: "entry", id: ID(1), entry: { text: "news" } })
    say({ type: "entry", id: ID(9), entry: { text: "false" } })
    say({ type: "title", panel: PANEL, title: "end" })
    await until(() => [first, second].every(({ told }) => told.at(-1).title === "end"))
    assert.deepEqual([of(first, "entry").map(({ entry }) => entry.text), of(second, "entry")], [["news"], []])
    second.close()
    await until(() => views().length === 3)
    assert.deepEqual(views()[2], { sessions: [ID(1)], files: ["/w/a.png"] })
    // Its agent-shop starts again and knows nothing of it.
    streams.forEach(stream => stream.destroy())
    streams.clear()
    await until(() => views().length === 4 && told.at(-1).type === "missed")
    assert.deepEqual([views()[3], of(first, "missed")], [views()[2], [{ type: "missed", id: ID(1) }]])
})

test("a file that is closed and opened again within one slow answer is told of again, and endless entries are fetched together", async () => {
    const name = path => `${ID(1)}:${path}`, tell = event => streams.forEach(stream => stream.write(`${JSON.stringify(event)}\n`)), views = () => asked.filter(({ what }) => what === "POST /api/streams/7/views"), files = () => told.filter(({ type, path }) => type === "file" && path === name("/w/a.png"))
    tell({ type: "file", path: "/w/a.png", id: "33333333-0000-4000-8000-000000000003", version: 2 })
    await until(() => files().at(-1)?.version === 2)
    const before = files().length, asks = views().length
    slow = 300
    await first.show({ sessions: [ID(1)], files: [name("/w/a.png"), name("/w/b.png")] })
    await first.show({ sessions: [ID(1)], files: [name("/w/b.png")] })
    await first.show({ sessions: [ID(1)], files: [name("/w/a.png"), name("/w/b.png")] })
    await until(() => files().length === before + 1)
    assert.equal(files().at(-1).version, 2)
    await wait(700)
    slow = 0
    assert.equal(views().length, asks + 1)
    for (let index = 0; index < 300; index++) tell({ type: "entry", id: ID(1), entry: { key: index, text: "x" } })
    tell({ type: "title", panel: PANEL, title: "after the entries" })
    await until(() => told.at(-1).title === "after the entries")
    assert.ok(told.filter(({ type }) => type === "entry").length <= 101)
})

test("its manager is set here, the lists of several come from wherever they are, and the switches of this service count", async () => {
    const before = asked.length
    assert.equal((await ask("POST", `/api/sessions/${ID(1)}/parent`, { manager: ID(9) })).status, 200)
    assert.match(readFileSync(at("home/hierarchy.json"), "utf8"), new RegExp(`"${ID(1)}": "${ID(9)}"`))
    const { sessions } = await ask("POST", "/api/batches/list", { kind: "wipe", ids: [ID(9), ID(1)] })
    assert.deepEqual(sessions.map(({ id, machine, error }) => [id, machine, error]), [[ID(1), "harbour", "It gave no list."], [ID(9), undefined, undefined]])
    assert.equal((await ask("POST", "/api/panels", { folder: at("work"), near: ID(99) })).status, 404)
    settings({ chat: false })
    await until(async () => (await ask("POST", `/api/sessions/${ID(1)}/say`, { text: "x" })).status === 403)
    assert.equal(asked.slice(before).filter(({ what }) => !/say$|list$/.test(what)).length, 0)
})

test("the lists of a container can't keep those from here out of the popup, whatever their form", async () => {
    const one = { id: ID(1), name: "s1", state: "idle", digest: "d", people: [], jobs: [], formerSessions: [], delete: [{ path: "/a", kind: "own", bytes: 1 }], keep: [] }, lists = async sessions => {
        ANSWERS["POST /api/batches/list"] = { sessions }
        const { sessions: [there, here] } = await ask("POST", "/api/batches/list", { kind: "wipe", ids: [ID(9), ID(1)] })
        assert.deepEqual([there.id, here.id, typeof here.digest], [ID(1), ID(9), "string"])
        return there.error ?? there.digest
    }
    for (const right of [[one], [one, one], [null, one]]) assert.equal(await lists(right), "d")
    for (const none of ["word", null, [], [{ ...one, id: ID(9) }]]) assert.equal(await lists(none), "It gave no list.")
    for (const wrong of [{ delete: "x" }, { delete: [null] }, { delete: [{ path: "/a", kind: "own" }] }, { people: undefined }, { keep: [{ path: "/a" }] }, { state: "constructor" }, { digest: 5 }]) assert.equal(await lists([{ ...one, ...wrong }]), "Its list can't be read.")
    delete ANSWERS["POST /api/batches/list"]
})

test("while it is away a request is refused with a sentence, and one that was under way may have been done", async () => {
    settings()
    const { underway } = await ask("POST", `/api/sessions/${ID(1)}/message?/hang`, {})
    process.kill(Number(readFileSync(at("net.pid"), "utf8")), "SIGKILL")
    await until(() => told.some(({ key }) => key === underway))
    assert.deepEqual(told.find(({ key }) => key === underway).answer, { error: "harbour didn't answer.", maybe: true, isCut: true })
    assert.match((await ask("GET", `/api/sessions/${ID(1)}/transcript`)).error, /^(harbour can't be reached now|The agent-shop of a1 on harbour doesn't answer now)\.$/)
})
