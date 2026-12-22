import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { sweep } from "../server/sweep.js"

const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-shop-test-")))
after(() => rmSync(root, { recursive: true }))

function world(name) {
    const base = join(root, name), agent = join(base, ".agent")
    for (const folder of ["outside", ".agent/deep/er", ".agent/checkout/.git", ".agent/bare/objects", ".agent/bare/refs"]) mkdirSync(join(base, folder), { recursive: true })
    for (const file of ["outside/precious", ".agent/a", ".agent/deep/er/b", ".agent/checkout/code", ".agent/bare/HEAD", ".agent/tracked"]) writeFileSync(join(base, file), "12345")
    symlinkSync(join(base, "outside"), join(agent, "deep/link"))
    symlinkSync(join(base, "outside"), join(agent, "tracked-link"))
    return { base, agent }
}
const act = () => {}
const rules = agent => ({ keepOwnLink: true, keepCheckouts: true, keep: path => path.startsWith(join(agent, "tracked")) ? "Git tracks it." : null })
const names = (agent, { kept }) => kept.map(({ path }) => path.slice(agent.length + 1)).sort()

test("the list and the deletion are the same walk; checkouts and tracked files stay", async () => {
    const { base, agent } = world("one")
    const listed = await sweep(agent, rules(agent))
    assert.ok(existsSync(join(agent, "a")))
    assert.deepEqual(names(agent, listed), ["bare", "checkout", "tracked", "tracked-link"])
    assert.equal(listed.links, 1)
    assert.deepEqual(await sweep(agent, { act, ...rules(agent) }), listed)
    assert.ok(!existsSync(join(agent, "a")) && !existsSync(join(agent, "deep")))
    assert.equal(readFileSync(join(base, "outside/precious"), "utf8") + readFileSync(join(agent, "checkout/code"), "utf8"), "1234512345")
})

test("a link goes itself, never what it leads to", async () => {
    const { base, agent } = world("two")
    await sweep(agent, { act })
    assert.ok(!existsSync(agent) && existsSync(join(base, "outside/precious")))
})

test("a path through a link is refused, an .agent that is a link stays", async () => {
    const { base } = world("three")
    symlinkSync(base, join(root, "alias"))
    assert.deepEqual((await sweep(join(root, "alias/.agent"), { act })).kept, [{ path: join(root, "alias/.agent"), reason: "Its folder is reached through a link." }])
    assert.ok(existsSync(join(base, ".agent/a")))
    symlinkSync(join(base, "outside"), join(base, "target"))
    await sweep(join(base, "target"), { act, keepOwnLink: true })
    assert.ok(lstatSync(join(base, "target")).isSymbolicLink() && existsSync(join(base, "outside/precious")))
    assert.equal(await sweep(join(root, "nothing/here")), null)
})

test("a folder or file of the same disk mounted inside stays whole", () => {
    const { base, agent } = world("four")
    mkdirSync(join(agent, "mount"))
    writeFileSync(join(agent, "deep/file"), "")
    const program = `import { sweep } from ${JSON.stringify(join(import.meta.dirname, "../server/sweep.js"))}
        console.log(JSON.stringify([await sweep(${JSON.stringify(agent)}), await sweep(${JSON.stringify(agent)}, { act() {} })]))`
    const [listed, done] = JSON.parse(execFileSync("unshare", ["-Urm", "sh", "-c", 'mount --bind "$1" "$2" && mount --bind "$3" "$4" && exec "$5" --input-type=module -e "$6"',
        "sh", join(base, "outside"), join(agent, "mount"), join(base, "outside/precious"), join(agent, "deep/file"), process.execPath, program], { encoding: "utf8" }))
    assert.deepEqual(listed, done)
    assert.deepEqual(names(agent, done), ["deep/file", "mount"])
    assert.ok(done.kept.every(({ reason }) => reason === "Another place is mounted here."))
    assert.equal(readFileSync(join(base, "outside/precious"), "utf8"), "12345")
})

test("something added during the walk stays with its reason, under its own path", async () => {
    const { agent } = world("five")
    const late = () => writeFileSync(join(agent, "deep/er/late"), "")
    const { kept } = await sweep(join(agent, "deep"), { act: late })
    assert.deepEqual(kept.map(({ path, reason }) => [path, reason]), [[join(agent, "deep/er"), "Something was added to it meanwhile."]])
})
