import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { at, ID, living, put, root, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
const { newTranscript, readOn } = await import("../server/transcript.js"), { agentRules, wipeList } = await import("../server/wipe-list.js")
const { wipe } = await import("../server/wipe.js"), { allowed, applySettings, record, setHierarchy } = await import("../server/sessions.js"), { newJob, jobKind } = await import("../server/jobs.js")
for (const number of [1, 2, 3, 4, 5, 6, 7]) {
    session(number, at(`W${number}`))
    put(`W${number}/.agent/deep/file`)
    put(`claude/file-history/${ID(number)}/x`)
    for (const kind of ["html", "json"]) put(`home/backgrounds/${ID(number)}.${kind}`)
    put(`home/panel/chosen/${ID(number)}.json`)
    await readOn(record(ID(number)).transcript = newTranscript(at(`claude/projects/p/${ID(number)}.jsonl`)), () => {})
}
applySettings({ buttons: true })
setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread: [] })

async function agree(number) {
    const list = await wipeList(ID(number)), { delete: found, keep, formerSessions, ...more } = list
    assert.ok(found.every(({ path }) => path.startsWith(root)))
    return { list, what: { ...more, agreed: found.map(({ path }) => path), former: formerSessions.map(({ id }) => id), kept: keep.map(({ path }) => path) } }
}
const agentIn = ({ list }) => list.delete.find(({ kind }) => kind === "agent"), whole = number => there(`W${number}/.agent/deep/file`)

test("git that fails doesn't mean that nothing is tracked", async () => {
    execFileSync("git", ["init", "-q", at("W1")])
    execFileSync("git", ["-C", at("W1"), "add", "-f", ".agent/deep/file"])
    assert.ok((await agree(1)).list.keep.some(({ reason }) => reason === "Git tracks it."))
    for (const broken of ["index", "HEAD"]) {
        const before = broken === "HEAD" ? readFileSync(at("W1/.git/HEAD")) : null
        put(`W1/.git/${broken}`, "broken")
        const agreed = await agree(1)
        assert.equal(agentIn(agreed), undefined)
        assert.match(agreed.list.keep.find(({ path }) => path === at("W1/.agent")).reason, /^Git doesn't say what it tracks here: /)
        if (before) put(`W1/.git/${broken}`, before)
    }
    await wipe((await agree(1)).what)
    assert.ok(whole(1) && !there(`claude/projects/p/${ID(1)}.jsonl`))
    assert.ok(!["html", "json"].some(kind => there(`home/backgrounds/${ID(1)}.${kind}`)) && !there(`home/panel/chosen/${ID(1)}.json`))
})

test("a damaged repository below a sound one doesn't mean that nothing is tracked", async () => {
    put("O/in/.agent/file")
    for (const folder of ["O", "O/in"]) execFileSync("git", ["init", "-q", at(folder)])
    assert.equal((await agentRules(at("O/in"))).keep(at("O/in/.agent")), null)
    put("O/in/.git/HEAD", "")
    assert.match((await agentRules(at("O/in"))).keep(at("O/in/.agent")), /^Git doesn't say what it tracks here: the repository in .*O\/in is damaged/)
})

test("a session that comes after the list saves the .agent, and the outcome says so", async () => {
    const agreed = await agree(2), process = await living(9, at("W2"))
    const more = await wipe(agreed.what)
    assert.deepEqual(more, [{ path: at("W2/.agent"), reason: "live-9 is running in this folder." }])
    assert.ok(whole(2) && !there(`claude/projects/p/${ID(2)}.jsonl`))
    process.kill()
    const ended = await agree(3)
    session(8, at("W3"))
    assert.match((await wipe(ended.what))[0].reason, /worked in this folder, too/)
    assert.ok(whole(3))
})

test("a folder without rights is named and the rest goes", async () => {
    put("W4/.agent/shut/file")
    chmodSync(at("W4/.agent/shut"), 0)
    const agreed = await agree(4)
    assert.deepEqual(agreed.list.keep.filter(({ path }) => path.includes("W4")), [{ path: at("W4/.agent/shut"), reason: "The rights to it are missing." }])
    assert.deepEqual(await wipe(agreed.what), [])
    chmodSync(at("W4/.agent/shut"), 0o700)
    assert.ok(there("W4/.agent/shut/file") && !there("W4/.agent/deep"))
})

test("a project folder that can't be listed is named", async () => {
    mkdirSync(at("claude/projects/shut"))
    chmodSync(at("claude/projects/shut"), 0)
    const { list } = await agree(7)
    chmodSync(at("claude/projects/shut"), 0o700)
    assert.match(list.keep.find(({ path }) => path.endsWith("/shut")).reason, /can't be listed \(EACCES\)/)
})

test("a program that goes on writing never leaves a failure without a transcript to click on", async () => {
    const agreed = await agree(7)
    // It writes whenever .agent is gone at a look at the switch, so the last time just before the transcript goes.
    const { buttons } = allowed, write = () => there("W7/.agent") || put("W7/.agent/late")
    Object.defineProperty(allowed, "buttons", { configurable: true, get: () => { write(); return buttons } })
    const { more, error } = await wipe(agreed.what).then(more => ({ more }), error => ({ error }))
    Object.defineProperty(allowed, "buttons", { value: buttons, writable: true })
    assert.equal(error, undefined)
    assert.deepEqual(more, [{ path: at("W7/.agent"), reason: "Something was written there again." }])
    assert.ok(there("W7/.agent/late") && !there(`claude/projects/p/${ID(7)}.jsonl`))
})

test("switched off means stop, and the next click has a new list", async () => {
    const agreed = await agree(5)
    applySettings({ buttons: false })
    await assert.rejects(wipe(agreed.what), /Stopped halfway.* Deleted so far: 0 files and folders, 0 bytes\./)
    assert.ok(whole(5))
    applySettings({ buttons: true })
    assert.deepEqual(await wipe((await agree(5)).what), [])
    assert.ok(!there("W5/.agent") && !there(`claude/projects/p/${ID(5)}.jsonl`))
})

test("a job that can't be saved leaves nothing behind that refuses the next click", async () => {
    jobKind("test", async () => {})
    mkdirSync(at("home/jobs"))
    chmodSync(at("home/jobs"), 0o500)
    const more = { session: ID(6), name: "six" }
    await assert.rejects(newJob("test", more), { status: 507, message: /can't be saved on the disk \(EACCES\)/ })
    chmodSync(at("home/jobs"), 0o700)
    assert.ok((await newJob("test", more)).id)
    rmSync(join(root, "home/jobs"), { recursive: true })
})
