import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, watch, writeFileSync } from "node:fs"
import { connect, createServer } from "node:net"
import { join } from "node:path"
import { test } from "node:test"
import { answers, listenAs } from "../panel/address.js"
import { at, put } from "./world.js"

put("sockets/none")
const file = name => at("sockets", name)
const server = () => createServer(socket => socket.on("error", () => {}).resume())

test("whoever sees the file can connect at once", async () => {
    const outcomes = []
    let next = null
    const watcher = watch(at("sockets"), (_, name) => name === next && existsSync(file(name)) && connect(file(name)).on("connect", function () {
        outcomes.push("connected")
        this.destroy()
    }).on("error", ({ code }) => outcomes.push(code)))
    const servers = Array.from({ length: 60 }, server)
    for (const [index, one] of servers.entries()) {
        next = `s${index}`
        assert.equal(await listenAs(one, file(next), at(`m${index}`)), true)
        while (outcomes.length <= index) await new Promise(setImmediate)
    }
    watcher.close()
    servers.forEach(one => one.close())
    assert.deepEqual([...new Set(outcomes)], ["connected"])
})

test("of several at once for one folder one stays, the others are told to go", async () => {
    const servers = Array.from({ length: 8 }, server)
    const first = await Promise.all(servers.map((one, index) => listenAs(one, file("same"), at(`n${index}`))))
    assert.equal(first.filter(Boolean).length, 1)
    servers.forEach((one, index) => first[index] || one.close())
    assert.equal(await answers(file("same")), true)
    assert.equal(await listenAs(servers.at(first[7] ? 0 : 7), file("same"), at("late")), false)
    servers.forEach(one => one.close())
})

test("a file left behind by a killed process is replaced", async () => {
    writeFileSync(file("left"), "")
    assert.equal(await answers(file("left")), false)
    const one = server()
    assert.equal(await listenAs(one, file("left"), at("fresh")), true)
    assert.equal(await answers(file("left")), true)
    one.close()
    // Several find it at once.
    writeFileSync(file("many"), "")
    const servers = Array.from({ length: 8 }, server)
    const first = await Promise.all(servers.map((one, index) => listenAs(one, file("many"), at(`o${index}`))))
    assert.deepEqual([first.filter(Boolean).length, await answers(file("many"))], [1, true])
    servers.forEach(one => one.close())
})

test("a folder whose process is there by now gets no second one", async () => {
    put("bin/systemd-run", `#!/bin/sh\necho started >> ${at("started")}\n`)
    chmodSync(at("bin/systemd-run"), 0o755)
    process.env.PATH = `${at("bin")}:${process.env.PATH}`
    const { SOCKETS, startUnit } = await import("../panel/unit.js"), one = server()
    mkdirSync(SOCKETS, { recursive: true })
    await listenAs(one, join(SOCKETS, "k"), at("k"))
    assert.equal(await startUnit(at("folder"), "k", "x"), null)
    assert.equal(existsSync(at("started")), false)
    one.close()
})
