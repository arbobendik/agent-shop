// One folder's background process (host.js) as the service sees it. Whatever becomes of it concerns only its own chats:
// nothing here waits without a limit, and what fails is a sentence for the chat that asked.
import { randomUUID } from "node:crypto"
import { connect } from "node:net"
import { talk } from "./lines.js"
import { Refusal } from "../server/requests.js"

const CHAT_VIEW = "claudeVSCodePanel"
const LONGEST_START = 25_000
const LONGEST_ANSWER = 10_000
// Its program starts meanwhile and reads a conversation that can be large.
const LONGEST_WAKE = 60_000
const ENDED = "The background process of this chat ended."
const SILENT = "The background process of this chat doesn't answer."

// The answer in time; a sentence instead of it is the reason why there is none.
async function within(answer, time = LONGEST_ANSWER) {
    let timer
    const late = new Promise(resolve => (timer = setTimeout(resolve, time, SILENT)))
    const first = await Promise.race([answer, late])
    clearTimeout(timer)
    if (typeof first === "string") throw new Refusal(503, first)
    return first
}

export class Background {
    panels = new Map() // id: {title, session, tiles}
    unsent = [] // what is meant for it before it has said hello
    opening = [] // resolvers, in the order of the requests
    views = new Map() // request id: resolver, for views and written words
    // takeWhole: see lines.js.
    constructor({ onMessage, onEnd, takeWhole }) {
        Object.assign(this, { onMessage, onEnd, takeWhole })
        // Itself as soon as it listens, or the reason why it never will.
        this.ready = new Promise(resolve => (this.settle = resolve))
    }

    connect(file) {
        const socket = connect(file)
        this.write = talk(socket, message => this.receive(message), this.takeWhole)
        // Always followed by "close".
        socket.on("error", () => {})
        socket.on("close", () => this.fail(ENDED))
    }
    fail(reason) {
        this.settle(reason)
        for (const resolve of [...this.opening, ...this.views.values()]) resolve(reason)
        this.onEnd(this, reason)
    }
    send(message) {
        if (this.pid) this.write(message)
        else this.unsent.push(message)
    }

    listens() {
        return within(this.ready, LONGEST_START)
    }
    // kept: see host.js.
    async open(session, kept) {
        await this.listens()
        const panel = new Promise(resolve => this.opening.push(resolve))
        this.send({ type: "open", session, kept })
        const { panel: id } = await within(panel)
        this.panels.get(id).session = session
        return id
    }
    // Gives an ended session his words. Answers null once its process has them, or the reason why it can't.
    async wake(panel, session, text) {
        const request = randomUUID()
        const written = new Promise(resolve => this.views.set(request, resolve))
        this.send({ type: "write", request, panel, session, text })
        return (await within(written, LONGEST_WAKE)).reason
    }
    // A new view of the panel: {html, view, state}.
    async view(panel) {
        const request = randomUUID()
        const view = new Promise(resolve => this.views.set(request, resolve))
        this.send({ type: "view", request, panel })
        return within(view)
    }

    RECEIVE = {
        hello: ({ type, panels, ...about }) => {
            Object.assign(this, about)
            for (const { panel, ...known } of panels) this.panels.set(panel, known)
            this.onMessage(this, { type })
            for (const message of this.unsent.splice(0)) this.write(message)
            this.settle(this)
        },
        opened: message => {
            this.panels.set(message.panel, { title: message.title })
            if (message.viewType === CHAT_VIEW && this.opening.length > 0) this.opening.shift()(message)
            else this.onMessage(this, message)
        },
        // A chat that is there already. The last service may have ended before it heard of it; then this one hears of it here.
        reveal: message => {
            if (!this.panels.has(message.panel)) this.panels.set(message.panel, {})
            if (this.opening.length > 0) this.opening.shift()(message)
            else this.onMessage(this, message)
        },
        unopened: ({ reason }) => this.opening.shift()?.(reason),
        view: message => this.answered(message),
        written: message => this.answered(message),
        // He cleared the conversation, or a forked one has got its own.
        moved: message => {
            this.panels.get(message.panel).session = message.session
            this.onMessage(this, message)
        },
        title: message => {
            this.panels.get(message.panel).title = message.title
            this.onMessage(this, message)
        },
        gone: message => {
            this.panels.delete(message.panel)
            this.onMessage(this, message)
        },
    }
    answered({ request, ...answer }) {
        this.views.get(request)?.(answer)
        this.views.delete(request)
    }
    receive(message) {
        // Said about a panel that is closed by now.
        if (message.panel && !["opened", "reveal"].includes(message.type) && !this.panels.has(message.panel)) return
        const handle = this.RECEIVE[message.type]
        if (handle) handle(message)
        else this.onMessage(this, message)
    }
}
