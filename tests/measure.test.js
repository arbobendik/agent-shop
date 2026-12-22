import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { test } from "node:test"
import { at, png } from "./world.js"

const { sizeTroubleAt, sizeTroubleOf } = await import("../server/measure.js"), { ShownFile, sendShownFile } = await import("../server/shown-files.js")
const BIG = [30_000, 20_000], SMALL = [7_000, 7_000], hex = text => Buffer.from(text.replace(/\s/g, ""), "hex")
const u16 = (...numbers) => Buffer.concat(numbers.map(number => Buffer.of(number >> 8, number & 255))), le16 = (...numbers) => u16(...numbers).swap16()
const le24 = number => Buffer.of(number & 255, number >> 8 & 255, number >> 16), box = (name, ...parts) => {
    const body = Buffer.concat(parts), head = Buffer.alloc(8, name.padStart(8))
    head.writeUInt32BE(body.length + 8)
    return Buffer.concat([head, body])
}
const ispe = ([width, height]) => box("ispe", Buffer.alloc(4), Buffer.alloc(2), u16(width), Buffer.alloc(2), u16(height)), riff = (kind, ...parts) => Buffer.concat([Buffer.from("RIFF....WEBP"), Buffer.from(kind), ...parts, Buffer.alloc(16)])
// Each kind with its measurements where they really stand, the large JPEG behind a preview and 200 KB of colours.
const KINDS = {
    png: size => png(...size),
    jpg: ([width, height]) => Buffer.concat([hex("ffd8 ffe1 0020"), Buffer.alloc(30, "\xff\xc0"), ...Array(4).fill(Buffer.concat([hex("ffe2 c002"), Buffer.alloc(0xc000)])), hex("ffff c2 0011 08"), u16(height, width), Buffer.alloc(20)]),
    gif: ([width, height]) => Buffer.concat([Buffer.from("GIF89a"), le16(9, 9), hex("80 00 00 000000 ffffff 21fe 03 616263 00 21f9 04 00000000 00 2c"), le16(0, 0, width, height), Buffer.alloc(20)]),
    webp: ([width, height]) => riff("VP8X", Buffer.alloc(8), le24(width - 1), le24(height - 1)),
    avif: size => Buffer.concat([box("ftyp", Buffer.from("avif....avifmif1")), box("free", Buffer.alloc(99)), box("meta", Buffer.alloc(4), ispe([64, 64]), ispe(size), ispe([9, 9]))]),
}
const both = async (name, content) => {
    writeFileSync(at(name), content)
    const said = await sizeTroubleAt(at(name))
    assert.equal(sizeTroubleOf(content.toString("base64")), said, name)
    return said
}

test("a picture that claims more than 50 million points is found out by its head, whatever its kind", async () => {
    for (const [kind, make] of Object.entries(KINDS)) {
        assert.equal(await both(`small.${kind}`, make(SMALL)), null, kind)
        const [width, height] = kind === "webp" ? [16_000, 16_000] : BIG
        assert.equal(await both(`big.${kind}`, make([width, height])), `This picture has ${width} × ${height} pixels. More than 50 million aren't shown.`)
    }
    assert.match(await both("small.webp", riff("VP8 ", Buffer.alloc(7), hex("9d012a"), le16(16_000, 16_000))), /16000 × 16000/)
    assert.match(await both("small.webp", riff("VP8L", Buffer.alloc(4), hex("2f ffffff0f"))), /16384 × 16384/)
})

test("what can't be measured isn't shown, and nothing is looked through for ever", async () => {
    const endless = Buffer.concat([hex("ffd8"), Buffer.alloc(5 << 20, 0xff)]), started = Date.now()
    for (const content of [Buffer.alloc(0), Buffer.from("<html>".repeat(20)), hex("ffd8ffe0"), KINDS.avif(SMALL).subarray(0, 130), png(0, 5), endless]) assert.match(await both("odd.png", content), /can't be read/)
    assert.ok(Date.now() - started < 5000)
})

test("a tile refuses it, also when it takes the place of a good one just before it is sent", async () => {
    const told = [], path = at("tile.png")
    writeFileSync(path, png(...BIG))
    const large = new ShownFile(path, message => told.push(message))
    await large.looking
    assert.match(told.at(-1).error, /30000 × 20000/)
    await assert.rejects(sendShownFile({ headers: {} }, {}, [null, large.id]), { status: 404 })
    writeFileSync(path, png(...SMALL))
    await large.look()
    assert.equal(told.at(-1).error, undefined)
    writeFileSync(path, png(...BIG))
    await assert.rejects(sendShownFile({ headers: {} }, {}, [null, large.id]), { status: 404, message: /30000 × 20000/ })
    large.close()
})
