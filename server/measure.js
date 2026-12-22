// The width and height of a picture, from the head of its file and by its content, as browsers judge, too. A file of a few KB
// can claim to have 30000 x 30000 pixels, and a browser would take 3.6 GB to draw it.
import { open } from "node:fs/promises"
import { READ_ONLY } from "./file-kind.js"

const MOST_PIXELS = 50e6
const LONGEST_META = 1 << 20
// More than any real picture has before its measurements; made-up ones could go on for ever.
const MOST_STEPS = 10_000
const FRAME_HEADS = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]
// Marks of a JPEG that stand alone, without a length.
const isAlone = mark => mark === 0x01 || mark >= 0xd0 && mark <= 0xd7

// Each asks for [position, length] and gets the bytes there, fewer at the end. Answers [width, height] or nothing.
function* jpeg() {
    for (let at = 2; ;) {
        const head = yield [at, 9]
        if (head.length < 9 || head[0] !== 0xff) return
        if (FRAME_HEADS.includes(head[1])) return [head.readUInt16BE(7), head.readUInt16BE(5)]
        at += head[1] === 0xff ? 1 : isAlone(head[1]) ? 2 : 2 + head.readUInt16BE(2)
    }
}
// The first frame can be larger than the screen it says at the beginning; browsers go by the larger one.
function* gif(head) {
    const table = flags => flags & 0x80 ? 3 << (flags & 7) + 1 : 0
    for (let at = 13 + table(head[10]); ;) {
        const block = yield [at, 9]
        if (block.length < 9) return
        if (block[0] === 0x2c) return [Math.max(head.readUInt16LE(6), block.readUInt16LE(5)), Math.max(head.readUInt16LE(8), block.readUInt16LE(7))]
        if (block[0] !== 0x21) return
        for (at += 2; ;) {
            const [length] = yield [at, 1]
            if (length === undefined) return
            at += 1 + length
            if (!length) break
        }
    }
}
function* webp(head) {
    const kind = head.toString("latin1", 12, 16)
    if (kind === "VP8X") return [1 + head.readUIntLE(24, 3), 1 + head.readUIntLE(27, 3)]
    if (kind === "VP8L") return [1 + (head.readUInt32LE(21) & 0x3fff), 1 + (head.readUInt32LE(21) >>> 14 & 0x3fff)]
    if (kind === "VP8 ") return [head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff]
}
// Its description names the size of each of its parts; the largest one counts.
function* avif() {
    for (let at = 0; ;) {
        const box = yield [at, 8]
        if (box.length < 8 || box.readUInt32BE(0) < 8) return
        const length = box.readUInt32BE(0)
        at += length
        if (box.toString("latin1", 4) !== "meta") continue
        if (length > LONGEST_META) return
        const meta = yield [at - length, length], sizes = []
        for (let part = meta.indexOf("ispe"); part >= 0 && part + 16 <= meta.length; part = meta.indexOf("ispe", part + 4))
            sizes.push([meta.readUInt32BE(part + 8), meta.readUInt32BE(part + 12)])
        return sizes.sort((a, b) => b[0] * b[1] - a[0] * a[1])[0]
    }
}
function* measure() {
    const head = yield [0, 32], text = head.toString("latin1")
    if (head.length < 32) return
    if (text.startsWith("\x89PNG\r\n\x1a\n") && text.startsWith("IHDR", 12)) return [head.readUInt32BE(16), head.readUInt32BE(20)]
    if (text.startsWith("\xff\xd8\xff")) return yield* jpeg()
    if (/^GIF8[79]a/.test(text)) return yield* gif(head)
    if (text.startsWith("RIFF") && text.startsWith("WEBP", 8)) return yield* webp(head)
    if (/^....ftyp(?:avif|avis|mif1)/s.test(text)) return yield* avif()
}

const judge = size => !size?.[0] || !size[1] ? "The width and height of this picture can't be read, so it isn't shown."
    : size[0] * size[1] > MOST_PIXELS ? `This picture has ${size[0]} × ${size[1]} pixels. More than ${MOST_PIXELS / 1e6} million aren't shown.` : null

// Why a picture isn't shown, or null. data: its content in base64, of which only the parts asked for are read.
export function sizeTroubleOf(data) {
    const steps = measure()
    let step = steps.next()
    for (let count = 0; !step.done && count < MOST_STEPS; count++) {
        const [from, length] = step.value, skipped = from % 3
        const part = Buffer.from(data.slice((from - skipped) / 3 * 4, Math.ceil((from + length) / 3) * 4), "base64")
        step = steps.next(part.subarray(skipped, skipped + length))
    }
    return judge(step.done ? step.value : null)
}
export async function sizeTroubleIn(handle) {
    const steps = measure()
    let step = steps.next()
    for (let count = 0; !step.done && count < MOST_STEPS; count++) {
        const [from, length] = step.value, { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from)
        step = steps.next(buffer.subarray(0, bytesRead))
    }
    return judge(step.done ? step.value : null)
}
export async function sizeTroubleAt(real) {
    const handle = await open(real, READ_ONLY)
    const trouble = await sizeTroubleIn(handle).then(trouble => trouble, ({ message }) => message)
    await handle.close()
    return trouble
}
