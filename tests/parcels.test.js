import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { test } from "node:test"
import { talk } from "../panel/lines.js"
import { Parcels } from "../panel/parcels.js"
import { forced } from "../panel/settings.js"

const PANEL = "00000001-0000-4000-8000-000000000000", VIEW = "00000002-0000-4000-8000-000000000000"
const answer = (length, more = {}) => ({ type: "panel", panel: PANEL, view: VIEW, message: { text: "ä".repeat(length) }, ...more })
const line = message => Buffer.from(JSON.stringify(message))

test("a whole conversation goes beside the stream, once, exactly as it came", () => {
    const told = [], parcels = new Parcels(event => told.push(event)), big = line(answer(200_000))
    assert.equal(parcels.take(big), true)
    const [{ parcel, ...event }] = told
    assert.deepEqual(event, { type: "panel", panel: PANEL, view: VIEW })
    assert.equal(parcels.fetch(parcel), big)
    assert.equal(parcels.fetch(parcel), null)
})

test("what is small, or for no single view, stays in the stream", () => {
    const told = [], parcels = new Parcels(event => told.push(event))
    for (const message of [answer(10), answer(200_000, { view: undefined }), { type: "tile", panel: PANEL, tile: { text: "x".repeat(400_000) } }]) assert.equal(parcels.take(line(message)), false)
    assert.deepEqual(told, [])
})

test("what nobody fetches doesn't stay in the memory", async () => {
    const told = [], parcels = new Parcels(event => told.push(event), 20)
    parcels.take(line(answer(200_000)))
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(parcels.lines.size, 0)
    assert.equal(parcels.fetch(told[0].parcel), null)
})

test("lines come whole and in order, however the socket cuts them", async () => {
    const heard = [], whole = [], messages = [{ a: "ä€😀" }, { b: "x".repeat(3000) }, { c: 1 }]
    for (const size of [1, 7, 1000, 100_000]) {
        const socket = Object.assign(new EventEmitter(), { write() {} }), all = Buffer.from(messages.map(message => JSON.stringify(message) + "\n").join(""))
        talk(socket, message => heard.push(message), line => line.length > 2000 && whole.push(JSON.parse(line)))
        for (let at = 0; at < all.length; at += size) socket.emit("data", all.subarray(at, at + size))
        await null
        await new Promise(setImmediate)
        assert.deepEqual([heard.splice(0), whole.splice(0)], [[messages[0], messages[2]], [messages[1]]])
    }
})

test("looking at a chat archives nothing, whatever his editor is set to", () => {
    assert.equal(forced("/start")["claudeCode.archiveInactiveSessions"], 0)
})
