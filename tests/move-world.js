// Two machines for the tests of a move: this service and one that stands for the agent-shop of a container, each with a configuration of
// its own, and the stand-ins for the two programs of the owner between them.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { after } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { twoPorts } from "./ports.js"
import { at, ENVIRONMENT, ID, put, putWhole } from "./world.js"

export const until = async (test, what = String(test), ms = 15_000) => {
    for (const end = Date.now() + ms; !await test() && Date.now() < end;) await wait(25)
    assert.ok(await test(), what)
}
// Instead of systemd: the session that is started answers its prompt at once, and its process lives for a moment.
put("bin/systemd-run", `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync, readdirSync, existsSync } = require("node:fs"), args = process.argv.slice(2), id = args.at(-1)
const home = args.find(arg => arg.startsWith("--setenv=CLAUDE_CONFIG_DIR=")).split("=")[2], prompt = readFileSync(args.find(arg => arg.startsWith("--property=StandardInput=file:")).split("file:")[1], "utf8")
const line = more => JSON.stringify({ sessionId: id, cwd: args.find(arg => arg.startsWith("--working-directory=")).split("=")[1], timestamp: new Date().toISOString(), ...more }) + "\\n"
const file = readdirSync(home + "/projects").map(name => home + "/projects/" + name + "/" + id + ".jsonl").find(existsSync)
appendFileSync(file, line({ type: "user", permissionMode: "bypassPermissions", message: { role: "user", content: prompt } }))
setTimeout(() => appendFileSync(file, line({ type: "assistant", effort: "low", message: { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "going on" }] } })), 300)
const child = require("node:child_process").spawn("sleep", ["2"], { detached: true, stdio: "ignore" })
child.unref()
writeFileSync(${JSON.stringify(at("pid"))}, String(child.pid))
`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)

const services = []
after(() => services.forEach(({ child }) => child.kill("SIGKILL")))
// where: the folder of its configuration in the world, "" for this machine.
async function service(where, settings) {
    const home = at(where, "home"), claude = at(where, "claude"), port = await twoPorts(), own = { ...ENVIRONMENT, CLAUDE_CONFIG_DIR: claude }, one = { url: `http://127.0.0.1:${port}`, port }
    for (const folder of ["sessions", "projects/p"]) mkdirSync(join(claude, folder), { recursive: true })
    put(join(where, "home/hierarchy.json"), "{}")
    put(join(where, "home/settings.json"), JSON.stringify({ chat: true, buttons: true, environment: own, ...settings }))
    one.start = async () => {
        one.child = spawn(process.execPath, [join(import.meta.dirname, "../server/main.js")], { stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"], env: { ...process.env, ...own, AGENT_SHOP_HOME: home, AGENT_SHOP_PORT: port, AGENT_SHOP_TMP: at(where, "tmp"), AGENT_SHOP_CACHE: at(where, "cache") } })
        await until(async () => one.secret = (await fetch(one.url).then(answer => answer.text(), () => "")).match(/secret" content="([^"]+)/)?.[1], `the service ${where} answers`)
    }
    one.stop = () => new Promise(resolve => one.child.once("exit", resolve) && one.child.kill("SIGKILL"))
    one.ask = async (method, path, body) => {
        const headers = { "x-agent-shop-secret": one.secret }, answer = await fetch(one.url + path, { method, headers, body: body && JSON.stringify(body) }), said = { status: answer.status, ...await answer.json() }
        if (!said.underway) return said
        for (;; await wait(50)) {
            const { outcome } = await one.ask("GET", `/api/outcomes/${said.underway}`)
            if (outcome) return { status: outcome.error ? 409 : 200, ...outcome }
        }
    }
    // What a page sees that is opened now.
    one.seen = async () => {
        const ending = new AbortController(), answer = await fetch(`${one.url}/api/events`, { headers: { "x-agent-shop-secret": one.secret }, signal: ending.signal })
        let text = ""
        for await (const part of answer.body.pipeThrough(new TextDecoderStream())) if ((text += part).includes("\n")) break
        ending.abort()
        return JSON.parse(text.split("\n")[0])
    }
    services.push(one)
    await one.start()
    return one
}

export const far = await service("far", {})
// given: what its agent-shop says otherwise, [[FROM, TO]].
export const net = (...given) => putWhole("net", JSON.stringify({ containers: { a1: { port: far.port, given: [[`${at("far")}/`, `${at("")}/`], ...given] } } }))
net()
const places = where => ({ claude: at(where, "claude"), shop: at(where, "home") })
// How the program that carries behaves: see carry.js.
export const carrying = more => putWhole("carry", JSON.stringify({ here: places(""), there: places("far"), ...more }))
carrying()
const program = name => [process.execPath, join(import.meta.dirname, `${name}.js`)]
export const here = await service("", { machines: { harbour: { connect: [...program("connect"), at("net")], carry: [...program("carry"), at("carry")] } } })
await until(async () => (await here.seen()).machines[0].isThere, "the machine is there")

export const fileOf = (number, where = "") => at(where, `claude/projects/p/${ID(number)}.jsonl`)
export const say = (number, text, where = "") => appendFileSync(fileOf(number, where), ["user", "assistant"].map(type => `${JSON.stringify({ type, sessionId: ID(number), cwd: at(`w${number}`), timestamp: new Date().toISOString(), entrypoint: "sdk-cli", permissionMode: "bypassPermissions", effort: "low", message: { role: type, model: "m", stop_reason: "end_turn", content: [{ type: "text", text }] } })}\n`).join(""))
export const session = async number => (await here.seen()).sessions.find(({ id }) => id === ID(number))
// With one look each time: between two of them its job can end.
export const untilIt = (number, test) => until(async () => test(await session(number) ?? {}), `${number}: ${test}`)
export async function made(number) {
    put(`w${number}/file`)
    say(number, "first")
    await until(() => session(number), `session ${number} is seen`)
}
export const move = (number, to, more) => here.ask("POST", `/api/sessions/${ID(number)}/move`, { to, ...more })
export const lock = (number, where = "") => existsSync(at(where, "home/moved", ID(number))) ? JSON.parse(readFileSync(at(where, "home/moved", ID(number)), "utf8")).state : null
// Until its job is over or asks him; answers the job or null.
export async function settled(number) {
    let job
    await until(async () => (job = (await session(number))?.job ?? null, !job || job.needs || job.step === "failed"), `the move of ${number} is over`)
    return job
}
