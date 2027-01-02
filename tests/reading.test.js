import assert from "node:assert/strict"
import { test } from "node:test"
import { at, ID, put, session } from "./world.js"

put("home/hierarchy.json", "{}")
const { known, onChange, publishAll } = await import("../server/sessions.js"), { readAnew, readTranscript } = await import("../server/watch.js")

test("whatever is told while a session is read, for the first time or anew, it is there and nobody hears that it is gone", async () => {
    const heard = []
    onChange(({ type, id, session }) => heard.push([type, id ?? session.id]))
    session(1, at("w"))
    const meanwhile = async work => {
        let isOver = false
        const over = () => isOver = true
        work.then(over, over)
        for (; !isOver; await new Promise(setImmediate)) publishAll()
        return work
    }
    await meanwhile(readTranscript(ID(1), at(`claude/projects/p/${ID(1)}.jsonl`)))
    assert.deepEqual([known(ID(1)), heard.splice(0)], [true, [["session", ID(1)]]])
    await meanwhile(readAnew(ID(1)))
    assert.deepEqual([known(ID(1)), heard], [true, []])
})
