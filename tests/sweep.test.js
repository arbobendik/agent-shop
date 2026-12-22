import assert from "node:assert/strict"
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
const rules = agent => ({ keepOwnLink: true, keepCheckouts: true, keep: path => path.startsWith(join(agent, "tracked")) ? "Git tracks it." : null })
const names = (agent, { kept }) => kept.map(({ path }) => path.slice(agent.length + 1)).sort()

test("the list and the deletion are the same walk; checkouts and tracked files stay", async () => {
    const { base, agent } = world("one")
    const listed = await sweep(agent, rules(agent))
    assert.ok(existsSync(join(agent, "a")))
    assert.deepEqual(names(agent, listed), ["bare", "checkout", "tracked", "tracked-link"])
    assert.equal(listed.links, 1)
    assert.deepEqual(await sweep(agent, { act: true, ...rules(agent) }), listed)
    assert.ok(!existsSync(join(agent, "a")) && !existsSync(join(agent, "deep")))
    assert.equal(readFileSync(join(base, "outside/precious"), "utf8") + readFileSync(join(agent, "checkout/code"), "utf8"), "1234512345")
})

test("a link goes itself, never what it leads to", async () => {
    const { base, agent } = world("two")
    await sweep(agent, { act: true })
    assert.ok(!existsSync(agent) && existsSync(join(base, "outside/precious")))
})

test("a path through a link is refused, an .agent that is a link stays", async () => {
    const { base } = world("three")
    symlinkSync(base, join(root, "alias"))
    await assert.rejects(sweep(join(root, "alias/.agent"), { act: true }))
    symlinkSync(join(base, "outside"), join(base, "target"))
    await sweep(join(base, "target"), { act: true, keepOwnLink: true })
    assert.ok(lstatSync(join(base, "target")).isSymbolicLink() && existsSync(join(base, "outside/precious")))
    assert.equal(await sweep(join(root, "nothing/here")), null)
})
