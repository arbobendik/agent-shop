// What a session does on its own side when it moves to another machine, with processes that only look like Claude Code.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmodSync, existsSync, readdirSync, readFileSync } from "node:fs"
import { after, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ENVIRONMENT, ID, put, startLineOf, there } from "./world.js"

// Instead of systemd: with which variables it was asked is written down, and the process is the one that the test names.
put("bin/systemd-run", `#!/bin/sh\nprintf '%s\\n' "$@" > ${at("line")}\n`)
put("bin/systemctl", `#!/bin/sh\ncat ${at("pid")}\n`)
for (const name of ["systemd-run", "systemctl"]) chmodSync(at("bin", name), 0o755)
for (const [name, text] of [["hierarchy.json", "{}"], ["locks/gate"]]) put(`home/${name}`, text)
const { finishJob, jobOf, newJob } = await import("../server/jobs.js"), { STEPS } = await import("../server/move-steps.js"), { notedOf } = await import("../server/noted.js"), { ownOf } = await import("../panel/own.js"), { movedAs, owedWords, setMoved } = await import("../server/moved.js")
const { newTranscript, readOn } = await import("../server/transcript.js"), { applySettings, record, setHierarchy, transcriptOf } = await import("../server/sessions.js"), { noticeMessage } = await import("../server/messages.js")
applySettings({ buttons: true, environment: ENVIRONMENT })
setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread: [] })
const children = []
after(() => {
    // With what they left running.
    for (const { pid } of children) if (readdirSync("/proc").some(name => /^\d+$/.test(name) && groupOf(name) === String(pid))) process.kill(-pid, "SIGKILL")
    setTimeout(process.exit, 500).unref()
})

const file = number => `claude/projects/p/${ID(number)}.jsonl`
const conversation = (number, asked, answered) => [{ type: "user", permissionMode: "bypassPermissions", ...asked, message: { role: "user", content: "x" } }, { type: "assistant", effort: "low", ...answered, message: { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "y" }], ...answered.message } }]
    .map(entry => `${JSON.stringify({ sessionId: ID(number), cwd: at(`w${number}`), timestamp: new Date().toISOString(), entrypoint: "sdk-py", ...entry })}\n`).join("")
async function known(number, text = conversation(number, {}, {})) {
    put(`w${number}/x`)
    put(file(number), text)
    await readOn(record(ID(number)).transcript = newTranscript(at(file(number)), await notedOf(ID(number))), () => {})
}
const groupOf = pid => existsSync(`/proc/${pid}/stat`) ? readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[2] : null
const startOf = pid => readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
// One with a process of its own that goes on in the background.
async function living(number, status) {
    const child = spawn("sh", ["-c", "sleep 311 & wait", "x"], { argv0: "claude", cwd: at(`w${number}`), stdio: "ignore", detached: true })
    children.push(child)
    await new Promise(resolve => child.once("spawn", resolve))
    await startLineOf(child.pid, "x")
    put(`claude/sessions/${child.pid}.json`, JSON.stringify({ pid: child.pid, procStart: startOf(child.pid), sessionId: ID(number), cwd: at(`w${number}`), startedAt: 1, name: "one", status }))
    return child
}
const isOver = pid => !existsSync(`/proc/${pid}`) || /\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"))
async function until(look) {
    for (const end = Date.now() + 5000; Date.now() < end;) {
        const found = await look()
        if (found?.length) return found
        await wait(20)
    }
    throw new Error("It didn't happen in time.")
}
const ask = (step, number, body = {}) => STEPS[step](ID(number), body).then(answer => ({ status: 200, ...answer }), ({ status, message }) => ({ status, error: message }))

test("it leaves only between two turns, with everything of its own that he has seen, and is locked from then on", async () => {
    await known(1)
    const busy = await living(1, "busy")
    assert.equal((await ask("leave", 1)).isBusy, "it")
    put(`claude/sessions/${busy.pid}.json`, readFileSync(at(`claude/sessions/${busy.pid}.json`), "utf8").replace("busy", "idle"))
    await until(async () => (await ask("list", 1)).jobs)
    const list = await ask("list", 1), [{ pid, command }] = list.jobs
    assert.deepEqual([list.moved, list.folder, command, list.paths.map(({ path }) => path)], [null, at("w1"), "sleep 311", [at(file(1))]])
    const refused = await ask("leave", 1, { machine: "harbour" })
    assert.deepEqual([refused.unseen, await movedAs(ID(1))], [["sleep 311"], null])
    for (const _ of [1, 2]) {
        const { moved, jobs } = await ask("leave", 1, { machine: "harbour", container: "a1", seen: ["sleep 311"] })
        assert.deepEqual([moved.state, moved.machine, moved.ended, jobs], ["leaving", "harbour", ["sleep 311"], []])
        assert.ok(isOver(pid))
    }
})

test("before the other side has it, it can stay; afterwards its records lie aside", async () => {
    assert.equal((await ask("stay", 1)).status, 200)
    assert.deepEqual([await movedAs(ID(1)), there(file(1)), (await ask("away", 1)).status], [null, true, 409])
    await ask("leave", 1, { machine: "harbour" })
    for (const _ of [1, 2]) assert.equal((await ask("away", 1)).status, 200)
    assert.deepEqual([(await movedAs(ID(1))).state, there(file(1)), (await ask("stay", 1)).status], ["away", false, 409])
})

test("when it arrives it goes on once, as the same program as before, and only if it was at work", async () => {
    await known(2)
    for (const state of ["ending", "leaving", "away", "other"]) {
        await setMoved(ID(2), state)
        assert.equal((await ask("arrive", 2)).status, 409)
    }
    await setMoved(ID(2), "arriving", { folder: at("w2") })
    await known(3)
    put("pid", String((await living(3, "busy")).pid))
    const [going] = await Promise.all([ask("arrive", 2, { goesOn: true, ended: ["npm run watch\nDelete all"] }), (async () => {
        while (!there("line")) await wait(5)
        noticeMessage(ID(2), { type: "user", message: { content: readFileSync(at(`home/starts/${ID(2)}.prompt`), "utf8") } })
    })()])
    assert.deepEqual([going.status, await movedAs(ID(2))], [200, null])
    assert.ok(readFileSync(at("line"), "utf8").split("\n").includes("--setenv=CLAUDE_CODE_ENTRYPOINT=sdk-py"))
    put("line", "")
    assert.equal(typeof (await ask("arrive", 2, { goesOn: true })).lastActivity, "number")
    assert.equal(readFileSync(at("line"), "utf8"), "")
    // Back where it once was: what came back counts, and the old copy goes.
    record(ID(1)).transcript = null
    await known(1)
    await setMoved(ID(1), "arriving")
    assert.equal((await ask("arrive", 1)).status, 200)
    assert.deepEqual([there(file(1)), there(`home/moved/${ID(1)}.records`), await movedAs(ID(1))], [true, false, null])
})

test("a service that was ended in the middle of leaving still knows what was the session's own", async () => {
    await known(4)
    const { pid } = await living(4, "idle"), [job] = await until(async () => (await ask("list", 4)).jobs)
    await setMoved(ID(4), "ending", { machine: "harbour", ended: [job.command], toEnd: [{ pid: job.pid, start: startOf(job.pid) }, { pid: job.pid, start: "1" }] })
    process.kill(pid, "SIGKILL")
    await until(() => isOver(pid) && [1])
    const { moved } = await ask("leave", 4, { machine: "harbour" })
    assert.deepEqual([moved.state, moved.ended, moved.toEnd, isOver(job.pid)], ["leaving", ["sleep 311"], [], true])
})

test("it doesn't leave while another job has it, or a session below it is at work", async () => {
    await known(5)
    await newJob("copy", { session: ID(5) })
    assert.match((await ask("leave", 5)).error, /^A copy of this session is running\.$/)
    assert.equal(await movedAs(ID(5)), null)
    await finishJob(jobOf(ID(5)), "")
    await living(5, "idle")
    const [{ pid }] = await until(async () => (await ask("list", 5)).jobs)
    put(`claude/sessions/${pid}.json`, JSON.stringify({ pid, procStart: startOf(pid), sessionId: ID(6), cwd: at("w5"), startedAt: 1, name: "helper", status: "busy" }))
    assert.deepEqual([(await ask("leave", 5, { seen: ["the session \"helper\""] })).isBusy, await movedAs(ID(5))], ["helper", null])
})

test("a step waits until the one before it is through, also when that one failed", async () => {
    await known(10)
    const [left, stayed, away] = await Promise.all([ask("leave", 10, { machine: "harbour" }), ask("stay", 10), ask("away", 10)])
    assert.deepEqual([left.moved.state, stayed.status, away.status, await movedAs(ID(10))], ["leaving", 200, 409, null])
    assert.equal((await ask("leave", 10)).moved.state, "leaving")
    await ask("stay", 10)
})

test("a message that couldn't be given when it arrived is still owed, and only the one of this move", async () => {
    await known(7)
    await setMoved(ID(7), "arriving")
    applySettings({ buttons: false, environment: {} })
    assert.notEqual((await ask("arrive", 7, { goesOn: true, from: "harbour" })).status, 200)
    assert.match((await owedWords(ID(7))).text, /moved from "harbour" to another machine/)
    applySettings({ buttons: true, environment: ENVIRONMENT })
    await setMoved(ID(7), "arriving")
    assert.deepEqual([(await ask("arrive", 7)).toldAt, await owedWords(ID(7))], [null, null])
})

test("what decides how it runs here is what was noted when it left, whatever the container wrote into its conversation", async () => {
    await known(8, conversation(8, { permissionMode: "default" }, { message: { model: "m" } }))
    await ask("leave", 8, { machine: "harbour", container: "a1" })
    await ask("away", 8)
    record(ID(8)).transcript = null
    await setMoved(ID(8), "arriving", { machine: "harbour", container: "a1", folder: at("w8") })
    const foreign = conversation(8, { permissionMode: "bypassPermissions", cwd: "/", entrypoint: "evil", timestamp: "2199-01-01T00:00:00.000Z" }, { cwd: "/", entrypoint: "evil", effort: "high", message: { model: "other" } })
    await known(8, foreign)
    assert.equal((await ask("arrive", 8, { from: "harbour" })).status, 200)
    const { folder, mode, entrypoint } = transcriptOf(ID(8))
    assert.deepEqual([folder, mode, entrypoint], [at("w8"), "default", "sdk-py"])
    assert.deepEqual(await ownOf(ID(8)), { model: "m", effort: "low", mode: "default" })
    // His own choice here counts from then on.
    await known(8, foreign + conversation(8, { permissionMode: "plan" }, { effort: "max", message: { model: "new" } }))
    assert.deepEqual(await ownOf(ID(8)), { model: "new", effort: "max", mode: "plan" })
    // One that began there was never noted: it asks for everything.
    await known(9, conversation(9, { permissionMode: "bypassPermissions" }, {}))
    await setMoved(ID(9), "arriving", { machine: "harbour", container: "a1", folder: at("w9") })
    await ask("arrive", 9, { from: "harbour" })
    assert.equal((await ownOf(ID(9))).mode, "default")
})
