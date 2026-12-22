import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, truncateSync, writeFileSync } from "node:fs"
import { after, test } from "node:test"
import { at, put } from "./world.js"

// Instead of the desktop: what would be started is written down, and every kind has the same program.
put("bin/systemd-run", `#!/bin/sh\necho "$@" >> ${at("started")}\n`)
put("bin/xdg-mime", '#!/bin/sh\n[ "$3" = application/zip ] || echo look.desktop\n')
for (const name of ["systemd-run", "xdg-mime"]) chmodSync(at("bin", name), 0o755)
put("share/applications/look.desktop", "[Desktop Action new]\nName=New Window\n\n[Desktop Entry]\nName=Looker\nExec=true %f\n\n[Desktop Action old]\nName=Old\n")
process.env.XDG_DATA_HOME = at("share")
process.env.PATH = `${at("bin")}:${process.env.PATH}`
const { isText } = await import("../server/file-kind.js"), { ShownFile, openShownFile, sendShownText } = await import("../server/shown-files.js")
const { Uri } = await import("../panel/basics.js"), { Documents } = await import("../panel/documents.js"), { Window } = await import("../panel/window.js")

const open = []
after(() => open.forEach(file => file.close()))
const shown = name => new Promise(resolve => open.push(new ShownFile(at(name), resolve)))
const opened = (id, version, more) => openShownFile(null, { writeHead() {}, end() {} }, [null, id], { version, ...more })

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

// A zip with these names in it, empty each, as office documents are.
function zip(...names) {
    const local = names.map(name => Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(22), Buffer.from([name.length, 0, 0, 0]), Buffer.from(name)]))
    const list = Buffer.concat(names.map(name => Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.alloc(24), Buffer.from([name.length, 0]), Buffer.alloc(16), Buffer.from(name)]))), end = Buffer.alloc(22)
    end.write("PK\x05\x06")
    end.writeUInt32LE(list.length, 12)
    end.writeUInt32LE(Buffer.concat(local).length, 16)
    return Buffer.concat([...local, list, end])
}

test("a program is offered by ending and content together, and it is that one which starts", async () => {
    writeFileSync(at("table.ods"), zip("content.xml"))
    const { id, program, version } = await shown("table.ods")
    assert.equal(program, "Looker")
    await opened(id, version)
    assert.equal(readFileSync(at("started"), "utf8"), `--user --quiet --collect --expand-environment=no -- gio launch ${at("share/applications/look.desktop")} ${at("table.ods")}\n`)
    // What lies there by now is another version, though of the same kind.
    writeFileSync(at("table.ods"), zip("content.xml", "more.xml"))
    await assert.rejects(opened(id, version), /changed a moment ago/)
    await assert.rejects(opened(id, undefined), /changed a moment ago/)
    assert.equal(readFileSync(at("started"), "utf8").split("\n").length, 2)
})

test("no program for what could be run, whatever it is called", async () => {
    const windows = "MZ\x90\0", entry = "[Desktop Entry]\nExec=x\0"
    const files = { "weights.dat": windows, setup: windows, "photo.jpg": windows, "table.xlsx": windows, "a.desktop": entry, "b.dat": entry, "page.html": "<html>\0", "plot.svg": "<svg/>", "x.reg": "R\0", "x.jar": zip("a"), "x.blend": "BLENDER\0",
        "font.ttf": "\0\x01\0\0", "macros.ods": zip("content.xml", "Basic/script-lc.xml"), "macros.docx": zip("word/vbaProject.bin"), "cut.docx": "PK\x03\x04 no list", "none.zip": zip("a"), "note.txt": "text" }
    for (const [name, content] of Object.entries(files)) {
        writeFileSync(at(name), content)
        const told = await shown(name)
        assert.equal(told.program, undefined, name)
        await assert.rejects(opened(told.id, told.version), /No program is opened/, name)
    }
    assert.equal(readFileSync(at("started"), "utf8").split("\n").length, 2)
})

test("pictures, sound, video and archives have their program", async () => {
    const files = { "a.PNG": "\x89PNG....IEND", "a.webp": "RIFF....WEBP", "a.mp4": "\0\0\0\x20ftypisom", "a.mkv": "\x1a\x45\xdf\xa3", "a.flac": "fLaC", "a.tar.gz": "\x1f\x8b", "a.pdf": "%PDF-1.5 %%EOF", "a.pptx": zip("ppt/slides/slide1.xml") }
    for (const [name, content] of Object.entries(files)) {
        writeFileSync(at(name), Buffer.from(content, "latin1"))
        assert.equal((await shown(name)).program, "Looker", name)
    }
})

test("a torn png is told, a whole one isn't", async () => {
    writeFileSync(at("whole.png"), "\x89PNG...IEND....")
    writeFileSync(at("torn.png"), "\x89PNG...")
    assert.deepEqual([(await shown("whole.png")).isTorn, (await shown("torn.png")).isTorn], [false, true])
})

test("a text is given to the page alone, in VSCodium it opens at its line, also from the home folder on", async () => {
    const text = async id => {
        let said
        await sendShownText(null, { writeHead() {}, end: body => said = body }, [null, id])
        return JSON.parse(said).text
    }
    const { kind, id, version } = await shown("a.txt"), picture = await shown("whole.png")
    assert.deepEqual([kind, await text(id)], ["text/plain", "ä text"])
    await assert.rejects(text(picture.id), /isn't there any more/)
    await opened(id, version, { editor: true, line: 3 })
    await opened(id, version, { editor: true, line: "3; x" })
    assert.deepEqual(readFileSync(at("started"), "utf8").split("\n").slice(-3, -1).map(line => line.split(" -- ")[1]), [`codium --goto ${at("a.txt")}:3`, `codium --goto ${at("a.txt")}:1`])
    const home = await new Promise(resolve => open.push(new ShownFile("~/no such file.txt", resolve)))
    assert.deepEqual([home.path, home.error], ["~/no such file.txt", "This file isn't there."])
})
