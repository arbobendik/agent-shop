// A move between two real services, broken before one change after the other, with stand-ins for the sessions and the two programs:
// node tests/trials/move-broken.mjs there|back here|far FIRST STRIDE kill|cut|away|gone. One line each: where it can run afterwards, how
// often its message stands in its conversation, and what it asked.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"

const [way, side, first, stride, how] = process.argv.slice(2), ENOUGH = 70_000, LONGEST = 90_000, AWAY_FOR = 4000
process.env.NODE_OPTIONS = `--import=${import.meta.dirname}/break-at.mjs`
const { far, fileOf, here, lock, made, move, say, session } = await import("../move-world.js"), { at, ID, putWhole, there } = await import("../world.js")
const one = side === "here" ? here : far, own = name => at(side === "here" ? "" : "far", name), net = readFileSync(at("net"), "utf8"), begun = Date.now()
const text = (number, where) => existsSync(fileOf(number, where)) ? readFileSync(fileOf(number, where), "utf8") : ""
const canRun = (number, where) => text(number, where) !== "" && !lock(number, where)
// Also of a session that is shown nowhere.
const failure = number => readdirSync(at("home/jobs")).filter(name => name.endsWith(".json")).map(name => JSON.parse(readFileSync(at("home/jobs", name), "utf8"))).find(job => job.session === ID(number) && job.step === "failed")?.error
const seen = number => session(number).then(found => found, () => undefined)
async function until(test) {
    for (const end = Date.now() + LONGEST; Date.now() < end; await wait(20)) if (await test()) return
    throw new Error(`It didn't come to this: ${test}`)
}
// Lets what was broken work again, as somebody would who repairs it. A container that is gone stays gone.
async function mend() {
    if (how === "kill") await one.start()
    if (how === "away") await wait(AWAY_FOR).then(() => renameSync(at("net.off"), at("net")))
}

for (let number = 1, step = +first; Date.now() - begun < ENOUGH; number++, step += +stride) {
    const to = way === "back" ? null : "harbour", notes = new Set()
    putWhole("net", net)
    await until(async () => (await here.seen()).machines[0].isThere)
    await made(number)
    if (way === "back") {
        const { status, error } = await move(number, "harbour")
        if (status !== 200) throw new Error(error)
        await until(async () => (await seen(number))?.machine === "harbour" && !(await seen(number)).job)
        say(number, "done there", "far")
        await until(async () => (await seen(number))?.show.text === "done there")
    }
    rmSync(own("steps"), { force: true })
    writeFileSync(own("arm"), `${step} ${how} ${number}`)
    move(number, to, { goesOn: true }).catch(() => {})
    let broken = null, over = null, calm = 0
    for (const end = Date.now() + LONGEST; !over && Date.now() < end; await wait(15)) {
        if (canRun(number, "") && canRun(number, "far")) notes.add("RUNS ON BOTH")
        broken ??= there(side === "here" ? "steps" : "far/steps") ? readFileSync(own("steps"), "utf8").split("\n").find(line => /^[A-Z]/.test(line)) : null
        if (broken && existsSync(own("arm"))) {
            rmSync(own("arm"), { force: true })
            if (how === "kill") await until(() => one.child.signalCode)
            await mend()
        }
        const found = await seen(number), job = found?.job
        // It takes a minute each time, and the answer is the same.
        if (job?.needs === "again" && how === "gone") {
            notes.add(`asks: ${job.text}${job.canGoBack ? " (offers the copy here)" : ""}`)
            over = "asks"
        } else if (job?.needs === "again" && !notes.has(`asks: ${job.text}`)) {
            notes.add(`asks: ${job.text}`)
            await here.ask("POST", `/api/jobs/${job.id}/again`, {})
        }
        const failed = broken && failure(number)
        if (failed) over = `${found ? "" : "SHOWN NOWHERE, "}failed: ${failed}`
        calm = found && !job && (broken || found.machine === to) ? calm + 1 : 0
        if (calm > 80) over = (found.machine ?? null) === to ? "moved" : "stays"
    }
    rmSync(own("arm"), { force: true })
    const all = text(number, "") + text(number, "far"), count = existsSync(own("steps")) ? readFileSync(own("steps"), "utf8").trim().split("\n").length : 0
    console.log(`${step} ${broken ?? "not broken"} | ${over ?? `NOT OVER ${JSON.stringify((await seen(number))?.job)}`} | here ${canRun(number, "")} there ${canRun(number, "far")} told ${(all.match(/you have been moved/g) ?? []).length}${way === "back" && !all.includes("done there") ? " LOST" : ""} ${[...notes].join("; ")}`)
    if (!broken) {
        console.log(`all ${count} changes`)
        break
    }
}
for (const { child } of [here, far]) child.kill("SIGKILL")
await wait(300)
process.exit()
