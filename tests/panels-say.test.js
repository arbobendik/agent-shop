import assert from "node:assert/strict"
import { test } from "node:test"
import { at, ID, living, session } from "./world.js"

const { Panels } = await import("../panel/panels.js"), { readHolders } = await import("../server/registry.js")
const { applySettings, record } = await import("../server/sessions.js"), { newTranscript, readOn } = await import("../server/transcript.js")

// What the full view hears of his words, without a messenger: the way there is what matters.
async function said(session, text) {
    const heard = []
    await new Panels(() => {}).say({ request: 7, session, text }, { send: message => heard.push(message) })
    return heard
}

test("his words from the full view reach the sending, and its answer comes back in plain words", async () => {
    applySettings({ chat: true })
    session(1, at("P1"))
    await living(1, at("P1"))
    await readOn(record(ID(1)).transcript = newTranscript(at(`claude/projects/p/${ID(1)}.jsonl`)), () => {})
    record(ID(1)).holder = (await readHolders()).find(({ id }) => id === ID(1))
    const answer = error => [{ type: "said", request: 7, outcome: { error: `Not delivered: ${error}` } }]
    assert.deepEqual(await said(ID(1), "hello"), answer("This session's process has no way to take messages."))
    assert.deepEqual(await said(ID(2), "hello"), answer("This session isn't known."))
    assert.deepEqual(await said(ID(1), "  "), answer("A message has between 1 and 100000 characters."))
})
