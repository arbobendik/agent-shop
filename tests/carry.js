// Stands in for the program that carries sessions to another machine and back: node carry.js FILE check|send|fetch|drop SESSION. In FILE:
// {"here": {"claude": FOLDER, "shop": FOLDER}, "there": {the same}, "container", "slow": ms before the end, "fail": a verb, "silent": true, "notice"}.
// The two configurations stand for the two machines. The session's own folder is on the same disk, so it stays where it is.
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"

const [FILE, verb, session] = process.argv.slice(2)
const { here, there, container = "a1", slow = 0, notice = [], fail, silent } = JSON.parse(readFileSync(FILE, "utf8"))
const say = line => process.stdout.write(`${JSON.stringify(line)}\n`), isLocked = ({ shop }) => existsSync(join(shop, "moved", session))
const end = (line, status) => {
    say(line)
    process.exit(status)
}
let text = ""
for await (const part of process.stdin) text += part
const what = JSON.parse(text)
appendFileSync(`${FILE}.log`, `${JSON.stringify({ verb, pid: process.pid, ...what })}\n`)

// On two real machines the paths are the same; here each has a configuration folder of its own, so the places of the session are looked for.
function copy(from, to) {
    for (const project of readdirSync(join(from.claude, "projects"))) for (const name of [session, `${session}.jsonl`]) {
        const path = join(from.claude, "projects", project, name), target = join(to.claude, "projects", project, name)
        if (!existsSync(path)) continue
        mkdirSync(dirname(target), { recursive: true })
        cpSync(path, `${target}.new`, { recursive: true })
        rmSync(target, { recursive: true, force: true })
        renameSync(`${target}.new`, target)
    }
}
if (verb === "check") end({ done: true, bytes: 2000, free: 10_000_000, seconds: 30, refusals: fail === "check" ? ["There isn't enough free space."] : [], stays: [] }, 0)
if (verb !== "drop" && !isLocked(here)) end({ error: "The session isn't locked here." }, 1)
if (verb === "fetch" && !isLocked(there)) end({ error: "The session isn't locked there." }, 1)
if (verb === "send") {
    mkdirSync(join(there.shop, "moved"), { recursive: true })
    writeFileSync(join(there.shop, "moved", session), JSON.stringify({ v: 1, state: "arriving" }))
}
say({ step: "copy", text: "Copying", bytes: 1000, of: 2000, container })
if (slow) await wait(slow)
if (silent) process.exit(1)
if (fail === verb) end({ error: `The ${verb} went wrong.` }, 1)
if (verb === "send") copy(here, there)
if (verb === "fetch") copy(there, here)
if (verb === "drop") for (const name of [`moved/${session}`, `moved/${session}.records`]) rmSync(join(there.shop, name), { recursive: true, force: true })
end({ done: true, ...verb === "send" && { container }, ...verb === "fetch" && { notice } }, 0)
