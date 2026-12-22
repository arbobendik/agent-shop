// What is too big for the pages' streams, such as a whole conversation: the stream only tells that it is there, and the page
// that shows this view fetches it. So nothing waits behind it, and a page that is slow with it isn't taken for one that stopped.
import { randomUUID } from "node:crypto"

const BIG = 256 << 10
const KEPT_MS = 60_000
// As the background process writes it, an older one, too.
const HEAD = /^\{"type":"panel","panel":"([0-9a-f-]{36})","view":"([0-9a-f-]{36})",/
const HEAD_LENGTH = 200

export class Parcels {
    lines = new Map() // id: the line, as it came
    // emit puts an event on the stream.
    constructor(emit, kept = KEPT_MS) {
        Object.assign(this, { emit, kept })
    }
    // Whether the line is one that goes this way.
    take(line) {
        const [, panel, view] = (line.length > BIG && line.toString("latin1", 0, HEAD_LENGTH).match(HEAD)) || []
        if (!panel) return false
        const parcel = randomUUID()
        this.lines.set(parcel, line)
        setTimeout(() => this.lines.delete(parcel), this.kept).unref()
        this.emit({ type: "panel", panel, view, parcel })
        return true
    }
    // Only one view asks for it, and only once.
    fetch(parcel) {
        const line = this.lines.get(parcel) ?? null
        this.lines.delete(parcel)
        return line
    }
}
