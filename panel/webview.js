import { randomUUID } from "node:crypto"
import { EventEmitter } from "./basics.js"
import { Conversation } from "./conversation.js"

// One view of the extension: a frame in the page. Loading the page anew makes a new view of the same panel.
export class WebviewPanel {
    active = true
    visible = true
    viewColumn = 1
    view = null
    state = undefined
    received = new EventEmitter()
    viewStateChanged = new EventEmitter()
    disposed = new EventEmitter()
    // Messages wait until the frame says that it listens.
    waiting = []
    constructor(window, viewType, title) {
        this.id = randomUUID()
        Object.assign(this, { window, viewType, currentTitle: title })
        this.onDidChangeViewState = this.viewStateChanged.event
        this.onDidDispose = this.disposed.event
        this.conversation = new Conversation({
            mayAct: () => window.mayAct,
            toExtension: message => this.received.fire(message),
            toView: message => (this.waiting ? this.waiting.push(message) : this.show(message)),
        })
        this.webview = {
            html: "",
            options: {},
            cspSource: "'self'",
            asWebviewUri: window.webUri,
            onDidReceiveMessage: this.received.event,
            postMessage: async message => {
                window.noteSaid(message.message)
                this.conversation.fromExtension(message)
                return true
            },
        }
    }
    get title() {
        return this.currentTitle
    }
    set title(title) {
        this.currentTitle = title
        this.window.send({ type: "title", panel: this.id, title })
    }
    show(message) {
        this.window.send({ type: "panel", panel: this.id, view: this.view, message })
    }
    startView() {
        this.view = randomUUID()
        this.waiting = []
        // The view counts openings that didn't last three seconds and refuses the third. Loading a page quickly isn't that.
        return { html: this.webview.html, view: this.view, state: { ...this.state, unfinishedOpen: undefined } }
    }
    // What the frame says: {type: "panel" | "frameReady" | "state", view, …}.
    receive({ type, view, message, state }) {
        if (view !== this.view) return this.window.send({ type: "panel", panel: this.id, view, superseded: true })
        if (type === "state") this.state = state
        if (type === "frameReady") {
            const waiting = this.waiting ?? []
            this.waiting = null
            waiting.forEach(held => this.show(held))
            this.window.showTilesAgain(this.id)
        }
        if (type === "panel") this.conversation.fromView(message)
    }
    reveal() {
        this.window.send({ type: "reveal", panel: this.id })
    }
    setVisible(visible) {
        this.active = this.visible = visible
        this.viewStateChanged.fire({ webviewPanel: this })
    }
    dispose(why = {}) {
        if (!this.window.panels.delete(this.id)) return
        this.window.closeTab(this.tab)
        this.disposed.fire()
        this.window.send({ type: "gone", panel: this.id, ...why })
    }
}
