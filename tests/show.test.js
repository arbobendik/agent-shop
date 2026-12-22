import assert from "node:assert/strict"
import { appendFileSync, renameSync, unlinkSync } from "node:fs"
import { test } from "node:test"
import { at, ID, living, png, put } from "./world.js"

const { momentOf, readStatus } = await import("../server/status.js")
const { callText, lastSentence, sendSeenPicture } = await import("../server/seen.js")
const { sessionOfId } = await import("../server/sessions.js")
const { start } = await import("../server/watch.js")

const picture = (words, width, height) => png(width, height, words)
const PNG = picture("x")
const clock = (day, time) => new Date(`2026-12-${day}T${time}:00`).getTime()
const file = number => at(`claude/projects/p/${ID(number)}.jsonl`)
const image = (data, media_type = "image/png") => ({ type: "image", source: { type: "base64", media_type, data: picture(data).toString("base64") } })
const entry = (number, more) => ({ sessionId: ID(number), timestamp: new Date().toISOString(), cwd: at("w"), ...more })
const said = (number, stop_reason, ...content) => entry(number, { type: "assistant", message: { model: "m", stop_reason, content } })
const asked = (number, content, more) => entry(number, { type: "user", message: { role: "user", content }, ...more })
const result = (number, id, ...content) => asked(number, [{ type: "tool_result", tool_use_id: id, content }])
const write = (number, ...entries) => appendFileSync(file(number), entries.map(entry => `${JSON.stringify(entry)}\n`).join(""))
const show = number => sessionOfId(ID(number))?.show
async function until(isSo, what) {
    for (const end = Date.now() + 8000; !isSo();) {
        assert.ok(Date.now() < end, `${what}: ${JSON.stringify([show(1), show(2), show(3)])}`)
        await new Promise(resolve => setTimeout(resolve, 20))
    }
}
async function pictureOf(number, address = show(number).picture.address) {
    const [, id, place] = address.match(/^\/picture\/([\w-]{36})\/(\d+-\d+)$/), response = { writeHead: (status, headers) => Object.assign(response, { status, headers }), end: body => response.body = body }
    await sendSeenPicture(null, response, [null, id, place])
    return [response.headers["content-type"], response.body.toString("latin1", 33, response.body.length - 8)]
}

test("a time of the day is the next one, or one that has just passed", () => {
    const cases = [["23:45", "22", "23:15", "22", "23:45"], ["09:00", "22", "23:15", "23", "09:00"], ["23:00", "22", "23:15", "22", "23:00"], ["23:30", "23", "00:10", "22", "23:30"], ["23:00", "22", "09:00", "22", "23:00"]]
    for (const [eta, day, written, then, time] of cases) assert.equal(momentOf(eta, clock(day, written)), clock(then, time), `${eta} at ${written}`)
    assert.equal(momentOf("2026-12-22T23:45+01:00", 0), Date.UTC(2026, 11, 22, 22, 45))
    for (const eta of ["24:00", "soon", "2026-13-40T99:99", 5, "in 20 min"]) assert.equal(momentOf(eta, 0), undefined)
})

test("what can't be used of a status is said, the rest counts", () => {
    assert.deepEqual(readStatus({ eta: null, text: " two\n lines ", bad: true, picture: "/x/a.PNG" }, 0), { eta: null, text: "two lines", bad: true, problem: null, path: "/x/a.PNG" })
    assert.deepEqual(readStatus({}, 0), { eta: null, text: null, bad: false, problem: null, path: null })
    assert.equal(readStatus({ text: "x".repeat(5000) }, 0).text.length, 200)
    for (const [said, problem] of [[{ eta: "later", text: "t" }, /eta/], [{ picture: "a.png", text: "t" }, /whole path/], [{ picture: "/a.svg", text: "t" }, /png, jpg/], [{ picture: "/a.html", text: "t" }, /png, jpg/], [{ bad: "no", text: "t" }, /"bad"/]]) {
        const status = readStatus(said, 0)
        assert.match(status.problem, problem)
        assert.deepEqual([status.text, status.path], ["t", null])
    }
    for (const said of [null, [], "x"]) assert.match(readStatus(said, 0).problem, /JSON object/)
})

test("what it does is named by its own words, or by the tool and what it works on", () => {
    assert.equal(callText("Bash", { command: "secret", description: "Run the tests" }), "Run the tests")
    assert.equal(callText("Bash", { command: "secret" }), null)
    assert.equal(callText("Edit", { file_path: "/a/b.js" }), "Edit b.js")
    for (const input of [null, undefined, "x", { file_path: ["/a"] }, { file_path: 5, description: {} }]) assert.equal(callText("Other", input), null)
    assert.equal(callText("mcp__browser__shoot", {}), "browser: shoot")
    assert.equal(lastSentence("Done.\n\n- **All** of `x.js` passes. See [the log](http://x). Nothing is left.\n\n```\ncode here\n```\n\n| a | b |"), "Nothing is left.")
    assert.equal(lastSentence("```\nonly code"), null)
    const before = Date.now()
    lastSentence(`x ${"[".repeat(1e6)}`)
    assert.ok(Date.now() - before < 500)
})

test("a box shows the newest picture its session has seen, and its own status above all", async () => {
    await Promise.all([1, 2, 3].map(number => living(number, at("claude"))))
    put("w/x")
    put(`claude/projects/p/${ID(1)}.jsonl`, "")
    write(1, asked(1, "Do it"), said(1, "tool_use", { type: "text", text: "I look." }, { type: "tool_use", id: "r", name: "Read", input: { file_path: "/x/one.png" } }))
    write(2, asked(2, "x"), result(2, "a", image("of another", "image/jpeg")), said(2, "end_turn", { type: "text", text: "All done. Good." }))
    write(3, asked(3, "x"), result(3, "a", image("script", "image/svg+xml")), asked(3, [image("pasted")]), result(3, "a", { type: "image", source: { type: "base64", media_type: "image/png", data: picture("large", 30_000, 30_000).toString("base64") } }, { type: "image", source: { type: "base64", media_type: "image/png" } }), { ...result(3, "a", image("theirs")), sessionId: ID(2) }, { ...result(3, "a", image("sub")), isSidechain: true })
    await start()
    assert.deepEqual({ ...show(1), picture: null }, { eta: null, text: "Read one.png", bad: false, own: "found", picture: null, problem: null })
    assert.deepEqual([show(2).text, show(3).picture, await pictureOf(2)], ["Good.", null, ["image/jpeg", "of another"]])
    write(1, result(1, "r", image("first"), { type: "text", text: "ü" }, image("second")))
    await until(() => show(1).picture, "seen by itself")
    const { address, before } = show(1).picture
    assert.deepEqual([await pictureOf(1), before, show(1).text], [["image/png", "second"], false, "I look."])
    write(1, said(1, "end_turn", { type: "text", text: "Seen." }), asked(1, "<task-notification>x", { origin: { kind: "task-notification" } }), asked(1, [image("page", "image/webp")], { isMeta: true }))
    await until(() => show(1).picture.address !== address, "the page of a PDF")
    assert.deepEqual([await pictureOf(1), show(1).picture.before], [["image/webp", "page"], false])
    await assert.rejects(pictureOf(1, address), { status: 404 })
    await assert.rejects(pictureOf(1, show(1).picture.address.replace(ID(1), ID(3))), { status: 404 })
    await new Promise(resolve => setTimeout(resolve, 5))
    write(1, said(1, "end_turn", { type: "text", text: "Seen." }), asked(1, "The next task", { isMeta: true, origin: { kind: "peer" } }))
    await until(() => show(1).picture.before, "older than the task")
    // Its process was killed while a command ran; the next task finds the call unanswered.
    write(2, said(2, "tool_use", { type: "tool_use", id: "old", name: "Bash", input: { description: "Old command" } }), asked(2, "The next task"))
    write(2, said(2, "tool_use", { type: "tool_use", id: "new", name: "Bash", input: { description: "New command" } }), result(2, "new"))
    await until(() => show(2).picture.before && show(2).text === "Good.", "nothing of the killed turn")

    const status = said => {
        put(`home/backgrounds/new`, typeof said === "string" ? said : JSON.stringify(said))
        renameSync(at("home/backgrounds/new"), at(`home/backgrounds/${ID(1)}.json`))
    }
    put("w/shot.png", PNG)
    status({ eta: "2026-12-22T23:45+01:00", text: "Third of five", bad: true, picture: at("w/shot.png") })
    await until(() => show(1).picture.address.startsWith("/file/"), "the picture it names")
    const named = show(1).picture.address
    assert.deepEqual({ ...show(1), picture: null }, { eta: Date.UTC(2026, 11, 22, 22, 45), text: "Third of five", bad: true, own: "status", picture: null, problem: null })
    put("w/shot.png", Buffer.concat([PNG, PNG]))
    await until(() => show(1).picture.address !== named, "written anew under the same name")
    unlinkSync(at("w/shot.png"))
    await until(() => /isn't there/.test(show(1).problem), "gone")
    assert.match(show(1).picture.address, /^\/picture\//)
    status("{half")
    await until(() => /JSON/.test(show(1).problem), "not valid")
    assert.deepEqual([show(1).own, show(1).eta], ["found", null])
    unlinkSync(at(`home/backgrounds/${ID(1)}.json`))
    await until(() => show(1).problem === null, "taken away")
    setTimeout(process.exit, 500).unref()
})
