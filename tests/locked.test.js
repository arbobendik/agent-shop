// What keeps a deletion from being whole: said in the list where it can be known, otherwise in words at the end.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { chmodSync, existsSync, readdirSync, statSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { after, afterEach, test } from "node:test"
import { setTimeout as wait } from "node:timers/promises"
import { at, ID, put, session, there } from "./world.js"

put("home/hierarchy.json", "{}")
const { newTranscript, readOn } = await import("../server/transcript.js"), { wipeList } = await import("../server/wipe-list.js"), { wipe } = await import("../server/wipe.js")
const { applySettings, record, setHierarchy } = await import("../server/sessions.js"), { sweep } = await import("../server/sweep.js")
applySettings({ buttons: true })
setHierarchy({ parents: new Map(), managers: new Map(), teamOf: new Map(), unread: [] })

async function known(number) {
    session(number, at(`L${number}`))
    await readOn(record(ID(number)).transcript = newTranscript(at(`claude/projects/p/${ID(number)}.jsonl`)), () => {})
    return at(`L${number}/.agent`)
}
// The list as he sees it, and what he agrees to by it.
async function agree(number) {
    const { delete: found, keep, formerSessions, ...list } = await wipeList(ID(number))
    return { keep, found, what: { ...list, agreed: found.map(({ path }) => path), former: [], kept: keep.map(({ path }) => path), gone: { entries: 0, bytes: 0 } } }
}
const mode = path => (statSync(path).mode & 0o777).toString(8)
const isThere = number => there(`claude/projects/p/${ID(number)}.jsonl`)
const locked = []
const lock = (path, bits = 0o555) => {
    chmodSync(path, bits)
    locked.push(path)
}
// The world is removed before any other "after", so each test unlocks its own.
afterEach(() => locked.splice(0).filter(existsSync).forEach(path => chmodSync(path, 0o755)))

test("folders of his own without the right to write go, too, and the answer counts what went", async () => {
    const agent = await known(1)
    for (const name of ["a/b/c/file", "a/other", "free"]) put(`L1/.agent/${name}`, "12345")
    chmodSync(join(agent, "a/other"), 0o444)
    for (const name of ["a/b/c", "a/b", "a"]) lock(join(agent, name))
    const { keep, what } = await agree(1)
    assert.deepEqual(keep, [])
    assert.deepEqual(await wipe(what), [])
    assert.ok(!existsSync(agent) && !isThere(1))
    // Three files, three folders and .agent itself, and the transcript.
    assert.deepEqual([what.gone.entries, what.gone.bytes > 15], [8, true])
})

test("rights change only where something goes: not behind a link, not in a checkout, and back again where something stays", async () => {
    const agent = await known(2)
    for (const name of ["mixed/tracked", "mixed/loose", "checkout/.git/HEAD", "checkout/code"]) put(`L2/.agent/${name}`)
    put("precious/file")
    symlinkSync(at("precious"), join(agent, "mixed/link"))
    execFileSync("git", ["init", "-q", at("L2")])
    execFileSync("git", ["-C", at("L2"), "add", "-f", ".agent/mixed/tracked"])
    for (const path of [at("precious"), join(agent, "checkout"), join(agent, "mixed")]) lock(path)
    const { what } = await agree(2)
    assert.deepEqual(await wipe(what), [])
    assert.deepEqual(["mixed/tracked", "mixed/loose", "mixed/link", "checkout/code"].map(name => there(`L2/.agent/${name}`)), [true, false, false, true])
    assert.deepEqual([at("precious"), join(agent, "checkout"), join(agent, "mixed")].map(mode), ["555", "555", "555"])
    assert.ok(there("precious/file") && !isThere(2))
})

test("what he may not read, or what belongs to somebody else, stands in the list before", async () => {
    const agent = await known(3)
    for (const name of ["unread/file", "unentered/file", "free"]) put(`L3/.agent/${name}`)
    lock(join(agent, "unread"), 0o300)
    lock(join(agent, "unentered"), 0o600)
    const { keep, what } = await agree(3)
    assert.deepEqual(keep.map(({ path, reason }) => [path, reason]).sort(), ["unentered", "unread"].map(name => [join(agent, name), "The rights to it are missing."]))
    assert.deepEqual(await wipe(what), [])
    assert.ok(there("L3/.agent/unread") && !there("L3/.agent/free") && !isThere(3))
    // Only looked at.
    assert.deepEqual((await sweep("/etc/ssl", { opens: true })).kept, [{ path: "/etc/ssl", reason: "It belongs to another user, and the rights to change it are missing." }])
})

test("a folder around .agent that is locked, or a file system that can only be read, stands in the list, too", async () => {
    const agent = await known(4)
    put("L4/.agent/file")
    lock(at("L4"))
    assert.deepEqual((await sweep(agent, { opens: true })).kept, [{ path: agent, reason: "The rights to it are missing." }])
    chmodSync(at("L4"), 0o755)
    const program = `import { sweep } from ${JSON.stringify(join(import.meta.dirname, "../server/sweep.js"))}
        console.log(JSON.stringify((await sweep(${JSON.stringify(agent)}, { act() {}, opens: true })).kept))`
    const kept = JSON.parse(execFileSync("unshare", ["-Urm", "sh", "-c", 'mount --bind "$1" "$1" && mount -o remount,ro,bind "$1" && exec "$2" --input-type=module -e "$3"', "sh", at("L4"), process.execPath, program], { encoding: "utf8" }))
    assert.deepEqual(kept, [{ path: agent, reason: "It lies on a file system that can only be read." }])
})
