import assert from "node:assert/strict"
import { test } from "node:test"
import { sessionOf } from "../server/processes.js"

const ID = "01234567-89ab-cdef-0123-456789abcdef", OTHER = "11111111-2222-3333-4444-555555555555"

test("the session a process writes to is read from its start line", () => {
    for (const line of [["--resume", ID], [`--resume=${ID}`], ["-r", ID], ["--session-id", ID], ["--fork-session", "--resume", OTHER, "--session-id", ID]])
        assert.equal(sessionOf(["/opt/claude-code/bin/claude", "-p", ...line, "--model", "x"]), ID)
    assert.equal(sessionOf(["/bin/bash", "/usr/local/bin/wrapper", "/x/native-binary/claude", "--resume", ID]), ID)
})

test("a fork, a prompt that names an option and other programs don't count", () => {
    assert.equal(sessionOf(["claude", "--resume", ID, "--fork-session"]), null)
    assert.equal(sessionOf(["claude", "-p", "--", "--resume", ID]), null)
    assert.equal(sessionOf(["vim", "--resume", ID]), null)
})
