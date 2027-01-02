import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { after, test } from "node:test"
import { carrying, far, fileOf, here, lock, made, move, net, say, session, settled, until, untilIt } from "./move-world.js"
import { at, ID, living, put, root, startLineOf } from "./world.js"

const text = (number, where) => readFileSync(fileOf(number, where), "utf8")

test("a session moves to another machine and back, with what it did there, and is locked wherever it doesn't run", async () => {
    await made(1)
    const list = await here.ask("GET", `/api/sessions/${ID(1)}/move?to=harbour`)
    assert.deepEqual([list.status, list.machine, list.to, list.folder, list.bytes, list.refusals, list.jobs], [200, "harbour", "harbour", at("w1"), 2000, [], []])
    const before = text(1)
    assert.equal((await move(1, "harbour")).status, 200)
    assert.match((await move(1, "harbour")).error, /A move of this session is running already/)
    await until(async () => (await session(1))?.machine === "harbour" && !await settled(1))
    assert.deepEqual([lock(1), lock(1, "far"), existsSync(fileOf(1)), text(1, "far")], ["away", null, false, before])
    say(1, "done there", "far")
    await until(async () => (await session(1)).show.text === "done there")
    assert.match((await move(1, "harbour")).error, /is on harbour\. Move it here first/)
    assert.equal((await move(1, null)).status, 200)
    await until(async () => (await session(1))?.machine === null && !await settled(1))
    assert.deepEqual([lock(1), existsSync(at(`home/moved/${ID(1)}.records`)), text(1).includes("done there")], [null, false, true])
})

test("one that was at work goes on there with one message, and the move is over when it has answered", async () => {
    await made(2)
    await move(2, "harbour", { goesOn: true })
    const job = await settled(2)
    assert.equal(job, null, JSON.stringify(job))
    assert.equal(text(2, "far").match(/you have been moved/g).length, 1)
    assert.match(text(2, "far"), /going on/)
})

test("before the other side has it, a failure or his calling off leaves it here, unlocked", async () => {
    await made(3)
    carrying({ fail: "check" })
    assert.deepEqual((await here.ask("GET", `/api/sessions/${ID(3)}/move?to=harbour`)).refusals, ["There isn't enough free space."])
    carrying({ fail: "send" })
    await move(3, "harbour")
    const job = await settled(3)
    assert.deepEqual([job.step, lock(3), lock(3, "far"), existsSync(fileOf(3))], ["failed", null, null, true])
    assert.match(job.error, /^The send went wrong\. w3 stays here\.$/)
    carrying({ slow: 9000 })
    const { job: id } = await move(3, "harbour")
    await until(async () => (await session(3)).job?.bytes === 1000)
    assert.equal(lock(3), "leaving")
    assert.equal((await here.ask("POST", `/api/jobs/${id}/cancel`, {})).status, 200)
    carrying()
    await until(async () => !await settled(3))
    assert.deepEqual([lock(3), (await session(3)).machine], [null, null])
    assert.match((await move(3, "lake")).error, /lake can't be reached now/)
    assert.equal(far.child.exitCode, null)
})

test("it waits for the end of the turn, and asks about a process that he hasn't seen before it ends one", async () => {
    await made(4)
    const child = spawn("sh", ["-c", "sleep 0.2; sleep 312 & touch started; wait", "x"], { argv0: "claude", cwd: at("w4"), stdio: "ignore", detached: true })
    after(() => child.exitCode === null && child.signalCode === null && process.kill(-child.pid, "SIGKILL"))
    await new Promise(resolve => child.once("spawn", resolve))
    await startLineOf(child.pid, "x")
    await until(() => existsSync(at("w4/started")))
    const start = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
    const is = status => put(`claude/sessions/${child.pid}.json`, JSON.stringify({ pid: child.pid, procStart: start, sessionId: ID(4), cwd: at("w4"), startedAt: 1, name: "w4", status }))
    is("busy")
    await until(async () => (await session(4)).state === "busy")
    const { job } = await move(4, "harbour", { seen: ["another one"] })
    await until(async () => (await session(4)).job?.step === "waiting")
    is("idle")
    const { needs, processes } = await settled(4)
    assert.deepEqual([needs, processes, lock(4), child.signalCode], ["processes", ["sleep 312"], null, null])
    assert.equal((await here.ask("POST", `/api/jobs/${job}/processes`, { seen: processes })).status, 200)
    await until(async () => (await session(4))?.machine === "harbour" && !await settled(4))
    assert.deepEqual([child.signalCode, lock(4)], ["SIGTERM", "away"])
})

test("what programs here run and came home changed waits for his word, while the session is still locked on both sides", async () => {
    const config = at("w5/.git/config"), aside = at("aside/.git/config"), back = async (words, body) => {
        put("w5/.git/config", "old")
        put("aside/.git/config", words)
        await move(5, "harbour")
        await until(async () => (await session(5))?.machine === "harbour" && !await settled(5))
        carrying({ notice: [{ path: config, aside, reason: "x" }] })
        const { job } = await move(5, null)
        for (const isFirst of [true, false]) {
            await until(async () => (await session(5))?.job?.needs === "notice")
            assert.deepEqual([(await session(5)).job.notice, lock(5), lock(5, "far"), readFileSync(config, "utf8")], [{ count: 1, files: [{ path: config, aside, target: null }] }, "arriving", "leaving", "old"])
            if (isFirst) await here.stop().then(here.start)
        }
        assert.equal((await here.ask("POST", `/api/jobs/${job}/notice`, {})).status, 400)
        assert.equal((await here.ask("POST", `/api/jobs/${job}/notice`, body)).status, 200)
        await untilIt(5, ({ machine, job }) => machine === null && !job)
        assert.equal(lock(5), null)
        carrying()
        return [readFileSync(config, "utf8"), existsSync(aside)]
    }
    await made(5)
    assert.deepEqual(await back("no", { take: false }), ["old", true])
    assert.deepEqual([await back("yes", { take: true }), readFileSync(`${config}.before-move`, "utf8")], [["yes", false], "old"])
})

test("when the way home breaks off after all files are here, it goes on there, and comes home the next time", async () => {
    await made(6)
    await move(6, "harbour")
    await until(async () => (await session(6))?.machine === "harbour" && !await settled(6))
    carrying({ fail: "fetch", late: true })
    for (const _ of [1, 2]) {
        const { job } = await move(6, null)
        await untilIt(6, ({ job: now }) => now?.id === job && now.step === "failed")
        assert.match((await session(6)).job.error, /^The fetch went wrong at its end\. w6 stays on harbour\.$/)
        assert.deepEqual([(await session(6)).machine, lock(6), lock(6, "far"), existsSync(fileOf(6))], ["harbour", "away", null, false])
    }
    carrying()
    say(6, "later", "far")
    await until(async () => (await session(6)).show.text === "later")
    await move(6, null)
    await until(async () => (await session(6))?.machine === null && !await settled(6))
    assert.deepEqual([text(6).includes("later"), existsSync(at(`home/moved/${ID(6)}.left`))], [true, false])
})

test("one that began there comes home into the folder of the one that was moved, and the program hears whose folder it was", async () => {
    await made(40)
    await move(40, "harbour")
    await until(async () => (await session(40))?.machine === "harbour" && !await settled(40))
    const file = `claude/projects/${at("w40").replace(/[^a-zA-Z0-9]/g, "-")}/${ID(41)}.jsonl`, sent = () => readFileSync(at("carry.log"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(({ verb, session }) => verb === "fetch" && session === ID(41)).map(({ sent }) => sent)
    put(`far/${file}`, text(40, "far").replaceAll(ID(40), ID(41)))
    await until(async () => (await session(41))?.machine === "harbour")
    carrying({ fail: "fetch" })
    await move(41, null)
    await until(async () => (await session(41)).job?.step === "failed")
    carrying()
    const { job } = await move(41, null)
    await untilIt(41, ({ machine, job: now }) => machine === null && !now || now?.id === job && now.step === "failed")
    assert.deepEqual([(await session(41)).machine, lock(41), lock(40), existsSync(at(file)), sent()], [null, null, "away", true, [ID(40), ID(40)]])
})

test("a copy that was made there comes home also when the one that was moved is deleted there or home already, and from nowhere else", async () => {
    const copied = async (number, copy, folder = `w${number}`) => {
        const file = `claude/projects/${at(folder).replace(/[^a-zA-Z0-9]/g, "-")}/${ID(copy)}.jsonl`
        put(`far/${file}`, text(number, "far").replaceAll(ID(number), ID(copy)).replaceAll(at(`w${number}`), at(folder)))
        await until(async () => (await session(copy))?.machine === "harbour")
    }, home = async number => {
        const { job } = await move(number, null)
        await until(async () => (await session(number))?.machine === null && !(await session(number)).job || (await session(number))?.job?.id === job && (await session(number)).job.step === "failed")
        return (await session(number)).job?.error ?? "home"
    }, notes = () => JSON.parse(readFileSync(at("home/left.json"), "utf8")).filter(({ folder }) => [at("w50"), at("w52")].includes(folder)).map(({ sent }) => sent)
    for (const number of [50, 52]) {
        await made(number)
        await move(number, "harbour")
        await until(async () => (await session(number))?.machine === "harbour" && !await settled(number))
        await copied(number, number + 1)
    }
    await copied(50, 54, "elsewhere")
    const { digest } = await here.ask("GET", `/api/sessions/${ID(50)}/wipe`)
    assert.ok((await here.ask("POST", `/api/sessions/${ID(50)}/wipe`, { digest })).job)
    await until(() => lock(50) === null)
    carrying({ keeps: true })
    assert.equal(await home(52), "home")
    // Also after a start of the service, which reads the locks.
    await here.stop().then(here.start)
    await until(async () => (await session(51))?.machine === "harbour" && (await session(54))?.machine === "harbour")
    assert.deepEqual([notes(), lock(52)], [[ID(50), ID(52)], null])
    // The one that is home already works there, or in a folder inside. That around it others work is no reason.
    mkdirSync(at("w52/in"), { recursive: true })
    const [inside, around] = [await living(55, at("w52/in")), await living(56, root)]
    assert.match((await here.ask("GET", `/api/sessions/${ID(53)}/move`)).refusals[0], /^live-55 works in this folder now/)
    assert.match(await home(53), /^live-55 works in this folder now, .* w52 stays on harbour\.$/)
    assert.deepEqual([existsSync(at("w52/in")), lock(53), lock(53, "far")], [true, null, null])
    inside.kill()
    await until(() => inside.signalCode)
    assert.deepEqual([await home(51), await home(53)], ["home", "home"])
    around.kill()
    // That folder never left from here.
    assert.match(await home(54), /isn't one that was moved to harbour from here, so nothing is written there/)
    carrying()
})

test("however the program that carries ends, the session goes on at one side and can be moved again", async () => {
    await made(7)
    const ended = async (to, how) => {
        carrying(how)
        const { job: id } = await move(7, to), its = async () => [(await session(7))?.job].find(job => job?.id === id)
        if (how.slow) await until(async () => (await its())?.bytes === 1000)
        if (how.slow) process.kill(JSON.parse(readFileSync(at("carry.log"), "utf8").trim().split("\n").at(-1)).pid, "SIGKILL")
        await until(async () => (await its())?.step === "failed")
        const { machine, job } = await session(7)
        return [machine, lock(7), lock(7, "far"), job.error]
    }, left = " What was there already stays: The drop went wrong."
    for (const [how, why] of [[{ fail: "send", late: true }, "The send went wrong at its end."], [{ silent: "send" }, "The program that carries it ended before it was through (1)."], [{ slow: 9000 }, "The program that carries it ended before it was through (stopped)."]])
        assert.deepEqual(await ended("harbour", how), [null, null, null, `${why} w7 stays here.`])
    assert.deepEqual(await ended("harbour", { fail: "send drop" }), [null, null, "arriving", `The send went wrong. w7 stays here.${left}`])
    carrying()
    await move(7, "harbour")
    await untilIt(7, ({ machine, job }) => machine === "harbour" && !job)
    for (const how of [{ fail: "fetch" }, { silent: "fetch" }, { slow: 9000 }]) assert.deepEqual((await ended(null, how)).slice(0, 3), ["harbour", "away", null])
    carrying({ fail: "drop" })
    await move(7, null)
    await untilIt(7, ({ machine, job }) => machine === null && !job)
    assert.deepEqual([lock(7), lock(7, "far")], [null, "away"])
    carrying()
})

test("between two versions of agent-shop nothing is moved, and nothing is ended for it", async () => {
    const reason = /^agent-shop on harbour is another version than here, so no session can be moved\./, others = [[['"commit":null', '"commit":"0a1b"']], [['"commit":null,', ""]]], list = async () => (await here.ask("GET", `/api/sessions/${ID(9)}/move`)).error
    const failed = async to => {
        const { job } = await move(9, to)
        await untilIt(9, ({ job: now }) => now?.id === job && now.step === "failed")
        return [(await session(9)).job.error.match(reason) !== null, (await session(9)).machine, lock(9), lock(9, "far")]
    }
    await made(9)
    net(...others[0])
    // It is known only when its container is there.
    assert.deepEqual(await failed("harbour"), [true, null, null, null])
    net()
    await move(9, "harbour")
    await untilIt(9, ({ machine, job }) => machine === "harbour" && !job)
    for (const given of others) {
        net(...given)
        await until(async () => reason.test(await list()))
        assert.deepEqual(await failed(null), [true, "harbour", "away", null])
    }
    // The same version with a list in another form.
    net(['"jobs":', '"other":'])
    await until(async () => await list() === "harbour gave a list that can't be read.")
    net()
    await until(async () => await list() === undefined)
    await move(9, null)
    await untilIt(9, ({ machine, job }) => machine === null && !job)
})

test("several are moved with one click, one after the other, and a line says what became of them", async () => {
    for (const number of [11, 12, 13]) await made(number)
    const go = (to, ...numbers) => here.ask("POST", "/api/batches/move", { to, sessions: numbers.map(number => ({ id: ID(number) })) }), batch = async id => (await here.seen()).batches.find(batch => batch.id === id)
    assert.match((await go(null, 11, 12)).error, new RegExp(`^Nothing was started: ${ID(11)} can't be moved\\. This session is here already\\.$`))
    assert.equal((await here.ask("POST", "/api/batches", { kind: "move", sessions: [{ id: ID(11) }] })).status, 400)
    const { batch: id } = await go("harbour", 11, 12)
    const states = new Set()
    await until(async () => (states.add((await batch(id)).members.map(({ state }) => state).join()), (await batch(id)).isOver))
    assert.ok(!states.has("works,works"), [...states].join(" "))
    const { to, text } = await batch(id)
    assert.deepEqual([to, text, lock(11), lock(12)], ["harbour", "2 moved.", "away", "away"])
    for (const number of [11, 12]) await until(async () => (await session(number))?.machine === "harbour")
    carrying({ fail: "drop" })
    const { batch: back } = await go(null, 11, 12)
    await until(async () => (await batch(back)).isOver)
    assert.match((await batch(back)).text, /^2 moved\. w11: harbour keeps its container: The drop went wrong\. w12: harbour/)
    carrying({ fail: "send" })
    const { batch: bad } = await go("harbour", 13)
    await until(async () => (await batch(bad)).isOver)
    assert.equal((await batch(bad)).text, "0 moved, 1 not: w13, because: The send went wrong. w13 stays here.")
    carrying()
})
