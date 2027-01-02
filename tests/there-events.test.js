import assert from "node:assert/strict"
import { test } from "node:test"
import { eventFrom } from "../server/there-events.js"

const own = ["p", "j", "k", "q"], container = { claims: id => own.includes(id), mayName: id => id === "s", urlOf: panel => `there/${panel}`, nameOf: path => `s:${path}`, machine: { name: "harbour" } }
const passes = event => assert.deepEqual(eventFrom(event, container), event), isDropped = event => assert.equal(eventFrom(event, container), null)

test("what a container says of its own sessions, jobs, answers and panels goes to the pages", () => {
    for (const event of [{ type: "delivered", id: "s" }, { type: "outcome", key: "k", answer: {} }, { type: "panel", panel: "p", view: 1, parcel: "q" },
        { type: "moved", panel: "p", session: "s" }, { type: "tile", panel: "p", tile: { kind: "question" } }, { type: "closed", panel: "p", reason: "x" }]) passes(event)
    assert.deepEqual(eventFrom({ type: "said", panels: { p: 3, other: 2, q: "x" } }, container), { type: "said", panels: { p: 3 } })
    assert.deepEqual(eventFrom({ type: "said" }, container), { type: "said", panels: {} })
})

test("nothing that names somebody else's id, no address of its own, and no kind that isn't known", () => {
    for (const event of [{ type: "undelivered", id: "other" }, { type: "job", job: { id: "j", session: "other" } }, { type: "job", job: { id: "other", session: "s" } }, { type: "job" }, { type: "outcome", key: "other" },
        { type: "panel", panel: "other" }, { type: "panel", panel: "p", parcel: "other" }, { type: "moved", panel: "p", session: "other" },
        { type: "machines", machines: [] }, { type: "sessions" }, { type: "entry", id: "s" }, {}]) isDropped(event)
    assert.equal(eventFrom({ type: "tile", panel: "p", tile: { kind: "file", path: "/etc/passwd" } }, container).tile.path, "s:/etc/passwd")
    assert.equal(eventFrom({ type: "opened", panel: "p", url: "javascript:alert(1)" }, container).url, "there/p")
})

test("the end of a job and a chat that opens say on which machine, whatever the container says", () => {
    for (const event of [{ type: "job", job: { id: "j", session: "s" } }, { type: "opened", panel: "p", url: "there/p" }]) assert.deepEqual(eventFrom({ ...event, machine: null }, container), { ...event, machine: "harbour" })
})
