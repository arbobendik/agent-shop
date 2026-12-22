import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { at, ID, living, session, there } from "./world.js"

const { keepText, takeBack } = await import("../server/kept.js"), { readHolders } = await import("../server/registry.js")
const { applySettings, record, sessionOfId } = await import("../server/sessions.js"), { newTranscript, readOn } = await import("../server/transcript.js")

async function known(number, kind) {
    session(number, at(`K${number}`))
    const process = await living(number, at(`K${number}`)), entry = record(ID(number))
    await readOn(entry.transcript = newTranscript(at(`claude/projects/p/${ID(number)}.jsonl`)), () => {})
    entry.holder = { ...(await readHolders()).find(({ id }) => id === ID(number)), kind, endsWithTurn: kind === "headless" }
    return process
}
const answer = async number => {
    let body = null
    await takeBack(null, { writeHead() {}, end: text => { body = JSON.parse(text) } }, [null, ID(number)])
    return body
}

test("only a session whose process ends with its turn can have a message for the end of its turn, and only one", async () => {
    applySettings({ chat: true })
    await known(1, "headless")
    await known(2, "editor")
    await keepText(ID(1), " later ")
    assert.equal(JSON.parse(readFileSync(at(`home/kept/${ID(1)}.json`), "utf8")).text, "later")
    assert.equal(sessionOfId(ID(1)).kept.text, "later")
    await assert.rejects(keepText(ID(1), "second"), { status: 409 })
    await assert.rejects(keepText(ID(2), "x"), { status: 409 })
    await assert.rejects(keepText(ID(3), "x"), { status: 404 })
})

test("taken back it is gone from the disk, and once only", async () => {
    assert.deepEqual(await answer(1), { text: "later" })
    assert.ok(!there(`home/kept/${ID(1)}.json`) && sessionOfId(ID(1)).kept === null)
    await assert.rejects(answer(1), { status: 404 })
})
