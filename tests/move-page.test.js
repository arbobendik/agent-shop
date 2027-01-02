import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// The page's modules name each other from the root of its address.
registerHooks({ resolve: (name, context, next) => next(name.startsWith("/") && name.endsWith(".js") && context.parentURL?.includes("/page/") ? new URL(`../page${name}`, import.meta.url).href : name, context) })
globalThis.location = { port: "9000" }
globalThis.document = { querySelector: () => ({ content: "" }), addEventListener() {} }
globalThis.addEventListener = () => {}
const { changedRows, present } = await import("../page/job.js"), { movesOf } = await import("../page/move.js"), { lostJob, missing } = await import("../page/lost.js"), { isFree } = await import("../page/actions.js")

const machine = (name, more) => ({ name, isThere: true, canCarry: true, ...more }), labels = (session, ...machines) => movesOf({ machine: null, job: null, ...session }, machines).map(({ words }) => words)
const shown = more => {
    const { words, buttons } = present({ name: "one" }, { kind: "move", step: "carrying", text: "Copying", to: "harbour", needs: null, error: null, ...more })
    return [words, ...buttons.map(({ label }) => label)]
}

test("a session can be moved to each machine that is there and has a program for it, and home from its own", () => {
    const all = [machine("harbour"), machine("quay", { canCarry: false }), machine("lake", { isThere: false }), machine("mole")]
    assert.deepEqual(labels({}, ...all), ["Move to harbour", "Move to mole"])
    assert.deepEqual([labels({ machine: "mole" }, ...all), labels({ machine: "quay" }, ...all)], [["Move home"], []])
    assert.deepEqual([labels({ job: { step: "queued" } }, ...all), labels({ job: { step: "failed" } }, ...all).length, labels({ machine: "mole", away: {} }, ...all)], [[], 2, []])
})

test("a move can be called off until the other side has it, and one that broke off after that goes on", () => {
    assert.deepEqual(shown({ bytes: 1e6, of: 2e6 }), ["Goes to harbour: 1.0 MB of 2.0 MB. Copying", "Call off"])
    assert.deepEqual(shown({ bytes: 1e6, of: 2e6, to: null })[0], "Comes home: 1.0 MB of 2.0 MB. Copying")
    assert.deepEqual([shown({ step: "arriving", handedOver: true }), shown({ step: "returning" })], [["Copying"], ["Copying"]])
    assert.deepEqual(shown({ step: "confirming", handedOver: true, needs: "again" }), ["Copying", "What now?"])
    assert.deepEqual(shown({ step: "confirming", handedOver: true, needs: "again", canGoBack: true }), ["Copying", "What now?", "Bring this copy back"])
    assert.deepEqual(["", 0].map(of => shown({ bytes: 0, of })[0]), ["Copying", "Copying"])
    assert.deepEqual([shown({ step: "failed", handedOver: true, error: "Broke off." }), shown({ step: "failed", error: "Broke off." })], [["Broke off.", "Go on"], ["Broke off."]])
})

test("what came home changed is listed with where the new one lies, and what was removed there is named as that", () => {
    const files = [{ path: "/w/.git/config", aside: "/a/config", target: null }, { path: "/w/.git", aside: "/a/git", target: "/else" }, { path: "/w/.claude/settings.json", aside: null, target: null }]
    assert.deepEqual(changedRows({ count: 4, files }), [["/w/.git/config", "changed or new", "the new one: /a/config"], ["/w/.git", "now a link", "to /else, the new one: /a/git"],
        ["/w/.claude/settings.json", "removed there", ""], ["and 1 more, which stay as they are whatever you choose", "", ""]])
})

test("one whose container is gone offers its copy, only while that machine can be asked, and no move", () => {
    const lost = { name: "one", lastActivity: Date.UTC(2027, 0, 1), lost: { machine: "harbour", since: 1, canAsk: true }, job: null }, labels = session => lostJob(session)?.buttons.map(({ label }) => label) ?? null
    assert.match(lostJob(lost).words, /^Its container on harbour is gone\. Here lies its conversation from .+\.$/)
    assert.deepEqual([labels(lost), labels({ ...lost, job: { step: "failed" } }), labels({ ...lost, job: { step: "waiting" } }), labels({ ...lost, lost: null })], [["Bring this copy back"], ["Bring this copy back"], null, null])
    const away = { ...lost, lost: { ...lost.lost, canAsk: false } }
    assert.deepEqual([labels(away), lostJob(away).words.endsWith("harbour can't be reached now.")], [[], true])
    // A deletion that failed says so itself, and only the X works on it.
    assert.deepEqual([lostJob({ ...lost, job: { kind: "wipe", step: "failed" } }), ["wipe", "copy"].map(name => isFree("lost", name)), isFree("job", "wipe")], [null, [true, false], false])
    assert.deepEqual(movesOf({ machine: null, ...lost }, [machine("harbour")]), [])
    assert.deepEqual([null, "/left"].map(newer => missing({ machine: "harbour", folder: "/w", at: 1, since: 2, newer }).length), [2, 3])
})

test("the line of a question says whether the one who was asked waits for an answer itself", () => {
    const words = missing => shown({ kind: "swap", step: "draft", needs: "missing", missing: { name: "m", ...missing } })[0]
    assert.deepEqual([{ what: "text", waits: true }, { what: "confirmation", waits: true }, { what: "text", waits: false }, { what: "confirmation", waits: false }].map(words),
        ["m waits for an answer itself", "m waits for an answer itself", "No word from m", "m didn't confirm"])
})
