// Stands in for the program that carries sessions to another machine and back: node carry.js FILE check|send|fetch|drop SESSION. In FILE:
// {"here": {"claude": FOLDER, "shop": FOLDER}, "there": {the same}, "container", "slow": ms before the end, "fail": the verbs, "late": true when everything is there already, "silent": a verb, "gone": true when its container doesn't exist any more, "notice"}.
// The two configurations stand for the two machines. The session's own folder is on the same disk, so it stays where it is.
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"

const [FILE, verb, session] = process.argv.slice(2)
const { here, there, container = "a1", slow = 0, notice = [], fail, gone, keeps, late, silent } = JSON.parse(readFileSync(FILE, "utf8"))
const fails = verb => Boolean(fail?.split(" ").includes(verb))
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
if (verb === "check" && silent === verb) process.exit(1)
if (verb === "check" && gone) end({ done: true, gone: true }, 0)
if (verb === "check") end({ done: true, bytes: 2000, free: 10_000_000, seconds: 30, refusals: fails("check") ? ["There isn't enough free space."] : [], stays: [] }, 0)
if (verb !== "drop" && !isLocked(here)) end({ error: "The session isn't locked here." }, 1)
if (verb === "fetch" && !isLocked(there)) end({ error: "The session isn't locked there." }, 1)
if (verb === "send") {
    mkdirSync(join(there.shop, "moved"), { recursive: true })
    writeFileSync(join(there.shop, "moved", session), JSON.stringify({ v: 1, state: "arriving" }))
}
say({ step: "copy", text: "Copying", bytes: 1000, of: 2000, container })
if (slow && verb !== "drop") await wait(slow)
if (silent === verb) process.exit(1)
if (fails(verb) && !late) end({ error: `The ${verb} went wrong.` }, 1)
if (verb === "send") copy(here, there)
if (verb === "fetch") copy(there, here)
if (fails(verb) && late) end({ error: `The ${verb} went wrong at its end.` }, 1)
if (verb === "drop" && gone) end({ done: true }, 0)
// The container goes with everything in it, and stays while another session is there.
const others = verb === "drop" ? readdirSync(join(there.claude, "projects")).flatMap(project => readdirSync(join(there.claude, "projects", project))).filter(name => name.endsWith(".jsonl") && name !== `${session}.jsonl`) : []
if (keeps && others.length) end({ error: `Its container stays, because this exists only there: the session ${others[0].slice(0, 36)}` }, 1)
if (verb === "drop") for (const path of [...[session, `${session}.records`].map(name => join(there.shop, "moved", name)), ...readdirSync(join(there.claude, "projects")).flatMap(project => [session, `${session}.jsonl`].map(name => join(there.claude, "projects", project, name)))])
    rmSync(path, { recursive: true, force: true })
end({ done: true, ...verb === "send" && { container }, ...verb === "fetch" && { notice } }, 0)
