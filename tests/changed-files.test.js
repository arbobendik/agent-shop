// What came home changed and is run here by other programs takes its place only as he saw it.
import assert from "node:assert/strict"
import { linkSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs"
import { test } from "node:test"
import { at, put, there } from "./world.js"
import { changedFiles, shownFiles, takeFiles, whatBecame } from "../server/changed-files.js"

const folder = at("w"), text = name => readFileSync(at(name), "utf8")
const given = (...names) => names.map(name => ({ path: at("w", name), aside: at("aside", name) }))
const taken = async (...names) => (await takeFiles(folder, (await changedFiles(given(...names))).files)).map(({ path }) => path)

test("each takes its place, and what was there lies beside it, never over something else", async () => {
    put("w/.git/config", "old")
    put("w/.git/config.before-move", "older")
    put("w/.claude/x")
    for (const name of [".git/config", ".claude/settings.json"]) put(`aside/${name}`, "new")
    mkdirSync(at("aside/sub"))
    mkdirSync(at("w/sub/.git"), { recursive: true })
    symlinkSync("/else\nwhere", at("aside/sub/.git"))
    const names = [".git/config", ".claude/settings.json", "sub/.git"], found = await changedFiles(given(...names))
    assert.deepEqual([shownFiles(found).files.map(({ target }) => target), found.count], [[null, null, "/else where"], 3])
    for (const _ of ["", "and again"]) assert.deepEqual(await takeFiles(folder, found.files), [])
    assert.deepEqual([text("w/.git/config"), text("w/.git/config.before-move"), text("w/.git/config.before-move-2"), text("w/.claude/settings.json")], ["new", "older", "old", "new"])
    assert.ok(readlinkSync(at("w/sub/.git")) && lstatSync(at("w/sub/.git.before-move")).isDirectory() && !there("aside/.git/config"))
})

test("an interruption between any two steps is made good", async () => {
    for (const [index, interrupt] of [({ path, before }) => renameSync(path, before), ({ path, aside, before }) => renameSync(path, before) ?? linkSync(aside, path)].entries()) {
        const name = `${index}/.git/hooks/pre-commit`
        put(`w/${name}`, "old")
        put(`aside/${name}`, "new")
        const { files } = await changedFiles(given(name))
        interrupt(files[0])
        assert.deepEqual([await takeFiles(folder, files), text(`w/${name}`), text(`w/${name}.before-move`), there(`aside/${name}`)], [[], "new", "old", false])
    }
})

test("what was removed there is put away here on his yes, never deleted, and what became of each is said", async () => {
    for (const name of ["a.json", "b.json", "c.json"]) put(`w/gone/${name}`, name)
    put("aside/gone/c.json", "new")
    const found = await changedFiles([...["a.json", "b.json"].map(name => ({ path: at("w/gone", name), aside: null })), ...given("gone/c.json")])
    assert.deepEqual(shownFiles(found).files[0], { path: at("w/gone/a.json"), aside: null, target: null })
    put("w/gone/b.json", "changed meanwhile")
    for (const _ of ["", "and again"]) assert.deepEqual((await takeFiles(folder, found.files)).map(({ path }) => path), [at("w/gone/b.json")])
    assert.deepEqual([there("w/gone/a.json"), text("w/gone/a.json.before-move"), text("w/gone/b.json"), text("w/gone/c.json")], [false, "a.json", "changed meanwhile", "new"])
    assert.equal(whatBecame({ ...found, count: 5 }, [found.files[1]]), ` What was here before is kept as ${at("w/gone/c.json.before-move")}. Gone here as it was removed there, but kept as ${at("w/gone/a.json.before-move")}. Removed there, but left here: ${at("w/gone/b.json")}. 2 more weren't asked about and stay as they are.`)
    assert.equal(whatBecame(found, [found.files[2]]).match(/left aside: \S+c\.json\./g).length, 1)
})

test("nothing goes to another place, through a link, or over what has changed since he was asked", async () => {
    for (const name of ["../out/.git/config", "l/.git/config", ".git/config.worktree"]) put(`aside/${name}`, "bad")
    for (const name of ["out/.git/config", "w/src/main.js", "far/.git/config"]) put(name, "mine")
    symlinkSync(at("far"), at("w/l"))
    assert.deepEqual(await taken("../out/.git/config", "l/.git/config"), given("../out/.git/config", "l/.git/config").map(({ path }) => path))
    put("w/.git/config.worktree", "seen")
    const { files } = await changedFiles([...given(".git/config.worktree"), { path: at("w/.git/commondir"), aside: at("w/src/main.js") }])
    rmSync(at("w/.git/config.worktree"))
    put("w/.git/config.worktree", "changed meanwhile")
    assert.equal((await takeFiles(folder, files)).length, 2)
    assert.deepEqual(["out/.git/config", "w/src/main.js", "far/.git/config", "w/.git/config.worktree"].map(text), ["mine", "mine", "mine", "changed meanwhile"])
    await assert.rejects(changedFiles([{ path: 1 }]), /can't be read/)
    assert.deepEqual([await changedFiles(), (await changedFiles(Array(200).fill(given(".git/config")[0]))).files.length], [null, 100])
})
