import assert from "node:assert/strict"
import { appendFileSync } from "node:fs"
import { after, test } from "node:test"
import { at, ID, living, put, session } from "./world.js"

put("home/locks/gate")
const { sendFixedText, tellFixedText, whatBecameOf } = await import("../server/fixed-texts.js"), { noticeMessage, Unsure, wakeInChat } = await import("../server/messages.js")
const { applySettings, onChange, record } = await import("../server/sessions.js"), { answerInTime, sendOutcome } = await import("../server/outcomes.js"), { newTranscript, readOn } = await import("../server/transcript.js")
applySettings({ buttons: true })
after(() => setTimeout(process.exit, 500).unref())

const TEXT = "Good job, continue :)", KEY = number => `${String(number).padStart(8, "0")}-0000-4000-8000-000000000000`
const file = number => at(`claude/projects/p/${ID(number)}.jsonl`)
const write = (number, entry, time = Date.now()) => appendFileSync(file(number), `${JSON.stringify({ sessionId: ID(number), cwd: at("W"), timestamp: new Date(time).toISOString(), ...entry })}\n`)
async function made(number) {
    session(number, at("W"))
    write(number, { type: "user", permissionMode: "default", message: { role: "user", content: "x" } })
    write(number, { type: "assistant", effort: "low", message: { model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "y" }] } })
    await readOn(record(ID(number)).transcript = newTranscript(file(number)), () => {})
}
async function ask(handler, match, more, url = "/") {
    let answer
    await handler({ url }, { writeHead: status => { answer = { status } }, end: text => Object.assign(answer, JSON.parse(text)) }, [null, ...match], more)
    return answer
}
const send = (number, key, kind = "praise") => ask(sendFixedText, [ID(number)], { kind, key })
const tell = (number, key, since = Date.now()) => ask(tellFixedText, [ID(number), key], null, `/x?since=${since}&kind=praise`)

// What the session's chat was asked, and what lets it answer.
const asked = []
let chat = async () => ({ reason: null })
wakeInChat(async ({ session, text }) => {
    asked.push(session)
    const answer = await chat()
    if (answer.reason === null) setImmediate(noticeMessage, session, { type: "user", message: { content: text } })
    return answer
})

test("the same press is sent once, whoever asks again and when, and another one is sent again", async () => {
    await made(1)
    let go
    chat = () => new Promise(resolve => { go = () => resolve({ reason: null }) })
    const all = [send(1, KEY(1)), send(1, KEY(1)), tell(1, KEY(1))]
    while (!go) await new Promise(setImmediate)
    go()
    const [first, second, told] = await Promise.all(all)
    assert.ok(first.delivered && first.at)
    assert.deepEqual([second, told, await tell(1, KEY(1)), await send(1, KEY(1)), asked.length], [first, first, first, first, 1])
    chat = async () => ({ reason: null })
    assert.equal((await send(1, KEY(2))).delivered, true)
    assert.equal(asked.length, 2)
})

test("what takes longer than a moment is answered with a key, and its outcome comes on the stream", async () => {
    const heard = [], ends = [], stop = onChange(event => event.type === "outcome" && heard.push(event)), slow = () => ask((request, response) => answerInTime(response, () => new Promise((...end) => ends.push(end))), [])
    const [good, bad] = await Promise.all([slow(), slow()])
    assert.ok(good.underway && bad.underway && good.underway !== bad.underway && !heard.length)
    assert.deepEqual(await ask(sendOutcome, [good.underway]), { status: 200, outcome: null })
    ends[0][0]({ delivered: true })
    ends[1][1](new Unsure(504, "Perhaps."))
    await new Promise(setImmediate)
    assert.deepEqual(heard, [{ type: "outcome", key: good.underway, answer: { delivered: true } }, { type: "outcome", key: bad.underway, answer: { error: "Perhaps.", maybe: true } }])
    assert.deepEqual(await ask(sendOutcome, [bad.underway]), { status: 200, outcome: { error: "Perhaps.", maybe: true } })
    await assert.rejects(ask(sendOutcome, [KEY(1)]), /Nobody knows/)
    stop()
})

test("a failure stays the answer to its key, and what wasn't sent can be sent under another", async () => {
    await made(2)
    chat = async () => ({ reason: "Another process runs this session now." })
    await assert.rejects(send(2, KEY(3)), /Another process/)
    const tries = asked.length
    await assert.rejects(send(2, KEY(3)), /Another process/)
    assert.deepEqual([await tell(2, KEY(3)), asked.length], [{ status: 200, error: "Another process runs this session now." }, tries])
})

test("one that never came is told so, and doesn't go any more when it comes late", async () => {
    await made(3)
    const before = asked.length
    assert.deepEqual(await tell(3, KEY(4)), { status: 200, never: true })
    await assert.rejects(send(3, KEY(4)), ({ status, message }) => status === 409 && /given up/.test(message))
    assert.deepEqual([await tell(3, KEY(4)), asked.length], [{ status: 200, never: true }, before])
    await assert.rejects(tell(3, KEY(5), ""), /time of the message/)
    await assert.rejects(send(3, "x"), /UUID/)
})

test("a record that had to give way isn't taken for a message that was never sent", async () => {
    await made(8)
    chat = async () => ({ reason: null })
    const since = Date.now()
    await send(8, KEY(6))
    write(8, { type: "user", message: { role: "user", content: TEXT } })
    for (let number = 0; number < 2000; number++) await tell(3, KEY(1000 + number))
    assert.equal((await tell(8, KEY(6), since)).delivered, true)
    // What the transcript doesn't show can still be underway for a while. The page isn't kept waiting for that.
    const { underway } = await tell(3, KEY(4), since)
    assert.deepEqual(await ask(sendOutcome, [underway]), { status: 200, outcome: null })
    assert.deepEqual(await tell(3, KEY(7), Date.now() + 1), { status: 200, never: true })
})

test("after a restart the transcript says what became of it, and what it can't say isn't sent again", async () => {
    const since = Date.now(), startedAt = since + 1, became = number => whatBecameOf(ID(number), TEXT, since, { startedAt, underwayFor: 0 })
    for (const number of [4, 5, 6, 7]) await made(number)
    write(4, { type: "user", message: { role: "user", content: TEXT } }, since - 1000)
    assert.deepEqual(await became(4), { never: true })
    write(5, { type: "user", message: { role: "user", content: TEXT } }, since + 5)
    assert.deepEqual(await became(5), { delivered: true, at: since + 5 })
    write(6, { type: "queue-operation", operation: "enqueue", content: TEXT }, since + 5)
    assert.match((await became(6)).error, /ended before it had read/)
    // A process of the time before the restart can still have it.
    for (const number of [6, 7]) await living(number, at("W"))
    assert.match((await became(6)).waiting, /inbox/)
    const { error, maybe } = await became(7)
    assert.ok(/^Nobody knows/.test(error) && maybe)
    assert.equal((await whatBecameOf(ID(99), TEXT, since, { startedAt, underwayFor: 0 })).maybe, true)
})
