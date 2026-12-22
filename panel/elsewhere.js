// A chat whose session is run by a process that isn't ours: in a terminal, in the editor, or headless. He reads along;
// what he writes goes there as a message, and what only that process could do is said to be out of reach.
import { randomUUID } from "node:crypto"
import { broughtText } from "../server/messages.js"

const PLACES = { terminal: "in a terminal", editor: "in VSCodium", headless: "without a window", panel: "in another chat of this page" }
const ONLY_TEXT = "Not sent: only text reaches a session that another process runs."

export class Elsewhere {
    holder = null
    busy = false
    // What he wrote last and hasn't been seen in the session's file: {uuid, text}.
    underway = null
    // show(message) goes to the view, say(text) to the session: {delivered}, {waiting} or {error};
    // giveBack(text) puts what didn't arrive into his message box again.
    constructor({ session, show, say, giveBack }) {
        Object.assign(this, { session, show, say, giveBack })
    }
    get place() {
        return `${PLACES[this.holder.kind]} (process ${this.holder.pid})`
    }
    // A plain sentence between the messages.
    note(content) {
        this.show({ type: "system", subtype: "informational", content, uuid: randomUUID(), session_id: this.session })
    }
    // The view learns from these two that a turn begins and ends.
    showBusy(busy) {
        if (busy === this.busy) return
        this.busy = busy
        this.show({ type: busy ? "system" : "result", subtype: busy ? "init" : "success", session_id: this.session })
    }
    // holder: {pid, kind, state, mode} or null when nobody runs the session any more.
    set(holder) {
        const before = this.holder
        this.holder = holder
        if (holder?.mode && holder.mode !== before?.mode)
            this.show({ type: "system", subtype: "status", permissionMode: holder.mode, session_id: this.session })
        this.showBusy(holder?.state === "busy")
        if (holder?.state === "waiting" && before?.state !== "waiting")
            this.note(`The session asks something ${this.place}. It can be answered only there.`)
    }

    // What the view tells the session's process.
    take(message) {
        if (message.type === "io_message" && message.message.type === "user") this.write(message.message)
        else if (message.type === "interrupt_claude") this.note(`The session runs ${this.place}. It can be stopped only there.`)
    }
    refusal() {
        return `Not available here: the session runs ${this.place}.`
    }
    async write({ uuid, message }) {
        const parts = [message.content].flat().map(part => (typeof part === "string" ? { type: "text", text: part } : part))
        const text = broughtText({ message: { content: parts } })
        this.underway = { uuid, text }
        this.busy = true
        const { waiting, error } = parts.every(({ type }) => type === "text") ? await this.say(text) : { error: ONLY_TEXT }
        if (error) this.fail(error)
        else if (waiting) this.note(waiting)
    }
    fail(error) {
        this.giveBack(this.underway.text)
        this.arrived()
        this.showBusy(this.holder?.state === "busy")
        this.note(error)
    }
    arrived() {
        this.show({
            type: "command_lifecycle",
            command_uuid: this.underway.uuid,
            state: "started",
            uuid: randomUUID(),
            session_id: this.session,
        })
        this.underway = null
    }
    // A message from the session's file. His own stands in the view already.
    read(message) {
        if (message.type === "user" && this.underway?.text === broughtText(message)) this.arrived()
        else this.show(message)
    }
}
