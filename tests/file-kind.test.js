import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, truncateSync, writeFileSync } from "node:fs"
import { after, test } from "node:test"
import { at, put } from "./world.js"

// Instead of the desktop: what would be started is written down.
put("bin/systemd-run", `#!/bin/sh\necho "$@" >> ${at("started")}\n`)
chmodSync(at("bin/systemd-run"), 0o755)
process.env.PATH = `${at("bin")}:${process.env.PATH}`
const { isText } = await import("../server/file-kind.js"), { ShownFile, openShownFile } = await import("../server/shown-files.js")
const { Uri } = await import("../panel/basics.js"), { Documents } = await import("../panel/documents.js"), { Window } = await import("../panel/window.js")

const open = []
after(() => open.forEach(file => file.close()))
const shown = name => new Promise(resolve => open.push(new ShownFile(at(name), resolve)))
const opened = id => openShownFile(null, { writeHead() {}, end() {} }, [null, id])

test("a text is one by its beginning; a pipe, a huge file, a picture and a program aren't", async () => {
    for (const [name, text, is] of [["a.txt", "ä text", true], ["empty", "", true], ["plot.svg", "<svg/>", false], ["program", "\x7fELF\0\0", false], ["late", `${"x".repeat(9000)}\0`, true]]) {
        put(name, text)
        assert.equal(await isText(at(name), at(name)), is, name)
    }
    execFileSync("mkfifo", [at("pipe.txt")])
    truncateSync(at("late"), (5 << 20) + 1)
    assert.deepEqual([await isText(at("pipe.txt"), at("pipe.txt")), await isText(at("late"), at("late"))], [false, false])
})

test("a click on a pipe or a data file blocks nothing: the page gets its place", async () => {
    const sent = [], window = new Window({ folder: at(), send: event => sent.push(event.tile), documents: new Documents() })
    for (const name of ["pipe.txt", "program"]) {
        await assert.rejects(window.showTextDocument(Uri.file(at(name))), /isn't a text/)
        await window.showFile(Uri.file(at(name)))
    }
    await window.showFile(Uri.file(at("a.txt")))
    assert.deepEqual(sent.map(({ kind, path }) => [kind, path]), [["file", at("pipe.txt")], ["file", at("program")], ["text", at("a.txt")]])
})

test("a program opens a data file by his click; nothing that would itself be run", async () => {
    put("table.ods", "PK\0")
    const { id, opens, size } = await shown("table.ods")
    assert.deepEqual([opens, size], [true, 3])
    await opened(id)
    assert.match(readFileSync(at("started"), "utf8"), new RegExp(`-- xdg-open ${at("table.ods")}\n$`))
    for (const name of ["a.desktop", "setup.exe", "tool.jar"]) put(name, "x\0")
    put("runs", "x\0")
    chmodSync(at("runs"), 0o755)
    for (const name of ["a.desktop", "setup.exe", "tool.jar", "runs", "pipe.txt"]) {
        const told = await shown(name)
        assert.equal(told.opens, false, name)
        await assert.rejects(opened(told.id), /can't be opened in a program/)
    }
    chmodSync(at("table.ods"), 0o755)
    await assert.rejects(opened(id), /can't be opened in a program/)
    assert.equal(readFileSync(at("started"), "utf8").split("\n").length, 2)
})

test("a torn png is told, a whole one isn't", async () => {
    writeFileSync(at("whole.png"), "\x89PNG...IEND....")
    writeFileSync(at("torn.png"), "\x89PNG...")
    assert.deepEqual([(await shown("whole.png")).isTorn, (await shown("torn.png")).isTorn], [false, true])
})
