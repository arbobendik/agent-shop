// Whether an agent's own HTML can take a browser's memory by accident. Tried in Firefox: only pictures with a great
// many points and copies of copies in an SVG do. Large measurements, blurs, layers, patterns and variables of CSS cost nothing.
import { sizeTroubleOf } from "./measure.js"

// Firefox takes 860 MB for 32,000 copies.
const MOST_COPIES = 10_000
const DEEPEST = 1000
const MOST_NESTED = 5
const DATA = /\bdata:([\w.+-]+\/[\w.+-]+)?((?:;[^,;"'()\s<>]*)*),/gi
const NO_PICTURE = /^(?:font\/|text\/|application\/(?:x-)?font|application\/vnd\.ms-fontobject)/i
const TAG = /<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>/gi
const ID = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const AIM = /(?:^|[\s:"'])href\s*=\s*["']?\s*#([^"'\s>]+)/i
const EMPTY = ["area", "br", "col", "hr", "img", "input", "meta", "source", "wbr"]

const bytesOf = text => Buffer.concat(text.split(/((?:%[0-9a-f]{2})+)/i).map((part, index) => index % 2 ? Buffer.from(part.replaceAll("%", ""), "hex") : Buffer.from(part)))
// The content of an address that begins at `from`, right behind its comma: it ends with the sign it is enclosed in.
function contentAt(text, start, from) {
    const end = { '"': /"/g, "'": /'/g, "(": /\)/g }[text[start - 1]] ?? /[\s>"')]/g
    end.lastIndex = from
    return text.slice(from, end.exec(text)?.index)
}

// How many elements a browser makes besides those written there. Each id has the elements and ids directly in it, and what
// its <use> copy.
function copiesIn(text) {
    const parts = new Map([["", { elements: 0, others: [] }]]), open = [{ id: "" }], isOpen = new Map()
    let written = 0
    for (const [, slash, tag, attributes] of text.matchAll(TAG)) {
        const name = tag.toLowerCase(), { id: around } = open.at(-1)
        if (slash) {
            // An end without a beginning ends nothing.
            while (isOpen.get(name)) {
                const { name: last } = open.pop()
                isOpen.set(last, isOpen.get(last) - 1)
                if (last === name) break
            }
            continue
        }
        const [, ...ids] = attributes.match(ID) ?? [], own = ids.find(id => id !== undefined), aim = /(?:^|:)use$/.test(name) && attributes.match(AIM)?.[1]
        written++
        parts.get(around).elements++
        if (aim) parts.get(around).others.push(aim)
        if (own && !parts.has(own)) {
            parts.set(own, { elements: 0, others: [] })
            parts.get(around).others.push(own)
        }
        if (attributes.endsWith("/") || EMPTY.includes(name)) continue
        open.push({ name, id: own || around })
        isOpen.set(name, (isOpen.get(name) ?? 0) + 1)
    }
    const sizes = new Map()
    const sizeOf = (id, depth) => {
        if (depth > DEEPEST) return Infinity
        // One that copies itself is left out by browsers.
        if (!sizes.has(id)) sizes.set(id, 0).set(id, parts.has(id) ? parts.get(id).others.reduce((sum, other) => sum + sizeOf(other, depth + 1), parts.get(id).elements) : 0)
        return sizes.get(id)
    }
    return sizeOf("", 0) - written
}

// Why this HTML or SVG isn't shown, or null.
export function harmIn(text, nested = 0) {
    if (nested > MOST_NESTED) return "Its pictures stand in each other too deep to be looked through."
    if (copiesIn(text) > MOST_COPIES) return `It makes more than ${MOST_COPIES.toLocaleString("en")} copies with <use>.`
    for (const { index, 0: { length }, 1: type = "", 2: more } of text.matchAll(DATA)) {
        if (NO_PICTURE.test(type) || !type && !more) continue
        const given = bytesOf(contentAt(text, index, index + length)), content = /;base64$/i.test(more) ? Buffer.from(given.toString(), "base64") : given
        const reason = /^image\/svg\+xml$/i.test(type) ? harmIn(content.toString(), nested + 1) : sizeTroubleOf(content.toString("base64"))
        if (reason) return reason
    }
    return null
}
