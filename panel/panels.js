// The service's side of the panels. Every folder with a panel has one background process (host.js), from its first
// panel to its last.
import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Background } from "./background.js"
import { installedExtension } from "./extension.js"
import { Parcels } from "./parcels.js"
import { besides, parentOf } from "./process.js"
import { CODE, SOCKETS, startUnit } from "./unit.js"
import { FRAMES_PORT } from "../server/config.js"
import { deliver } from "../server/messages.js"
import { waitForEnd } from "../server/processes.js"
import { allowed } from "../server/sessions.js"

const keyOf = folder => createHash("sha256").update(folder).digest("hex").slice(0, 16)
const LONGEST_RENEWAL = 3000
const NOTICED_WITHIN = 2000
const urlOf = panel => `http://127.0.0.1:${FRAMES_PORT}/panel/${panel}`

export class Panels {
    backgrounds = new Map() // key of the folder: Background
    holders = new Map() // session: {pid, kind, state} of the process that runs it
    actions = false
    besides = besides
    isServing = false
    kept = new Map() // session: {state, tiles} that a background process of older code left for the next one
    // emit puts an event of the contract on the stream.
    constructor(emit) {
        this.emit = emit
        this.parcels = new Parcels(emit)
        mkdirSync(SOCKETS, { recursive: true, mode: 0o700 })
        // The background processes that outlived the last service.
        for (const key of readdirSync(SOCKETS)) this.add(key).connect(join(SOCKETS, key))
    }

    add(key) {
        const background = new Background({
            onMessage: (from, message) => this.receive(from, message),
            takeWhole: line => this.parcels.take(line),
            onEnd: (from, reason) => {
                for (const panel of from.panels.keys()) this.emit({ type: "closed", panel, reason })
                if (this.backgrounds.get(key) !== from) return
                this.backgrounds.delete(key)
                // Left behind by a process that was killed.
                rmSync(join(SOCKETS, key), { force: true })
            },
        })
        background.send({ type: "actions", allowed: this.actions })
        for (const [session, holder] of this.holders) background.send({ type: "holder", session, holder })
        this.backgrounds.set(key, background)
        return background
    }
    // Answered at once; whether it starts, its `ready` tells.
    start(folder) {
        const key = keyOf(folder)
        const background = this.add(key)
        const extension = installedExtension()
        if (extension)
            startUnit(folder, key, extension).then(trouble => (trouble ? background.fail(trouble) : background.connect(join(SOCKETS, key))))
        else background.fail("Claude Code's extension for VSCodium isn't installed.")
        return background
    }

    // Who runs a session, or null; every background process hears of it.
    noteHolder(session, holder) {
        if (JSON.stringify(this.holders.get(session) ?? null) === JSON.stringify(holder)) return
        if (holder) this.holders.set(session, holder)
        else this.holders.delete(session)
        this.tellAll({ type: "holder", session, holder })
        // One from before it could be asked may be free now, a moment after it has noticed that itself.
        const old = holder ? [] : [...this.backgrounds.values()].filter(({ pid, code }) => pid && !code)
        if (old.length) setTimeout(() => old.forEach(background => this.renew(background)), NOTICED_WITHIN)
    }

    // {panel, url}. A session with a panel keeps that one.
    async open({ session, folder }) {
        const key = keyOf(folder)
        const holder = this.holders.get(session)
        if (holder?.kind === "panel") await this.backgrounds.get(key)?.listens()
        const owner = holder && [...this.backgrounds.values()].find(({ pid }) => pid && pid === parentOf(holder.pid))
        const background = owner ?? this.backgrounds.get(key) ?? this.start(folder)
        const kept = this.kept.get(session)
        this.kept.delete(session)
        const panel = await background.open(session, kept).then(
            panel => panel,
            // It left in this moment; the next one is asked.
            error => (background.hasLeft ? this.open({ session, folder }) : Promise.reject(error)),
        )
        if (panel.url) return panel
        return { panel, url: urlOf(panel) }
    }
    // Wakes an ended session with words, so that it can ask him in its chat. The answer: see wakeInChat in server/messages.js.
    async wake({ session, folder, text }) {
        const { panel, trouble } = await this.open({ session, folder }).then(
            opened => opened,
            error => ({ trouble: error.message }),
        )
        if (trouble) return { missing: `its chat didn't open (${trouble})` }
        const background = this.of(panel)
        if (background.writes) return { reason: await background.wake(panel, session, text) }
        return { missing: "another session still runs in this folder's older chat process" }
    }
    async say({ request, session, text }, from) {
        const outcome = await deliver(session, text, { his: true, wanted: () => allowed.chat }).then(
            result => result,
            error => ({ error: `Not delivered: ${error.message}` }),
        )
        from.send({ type: "said", request, outcome })
    }

    // Background processes outlive an update of the service with their old code. Each that has another one than ours goes as
    // soon as it runs no session, and its chats open again in a new process. No session is ended for it. Resolves once it has
    // gone or said that it stays.
    renew(background, atOnce = false) {
        if (background.code === CODE || background.hasLeft || background.closing) return Promise.resolve()
        const known = [...background.panels].map(([panel, { session = null }]) => ({ panel, session, tiles: [] }))
        if (!background.code && !this.mayClose(background, known, atOnce)) return Promise.resolve()
        const answered = new Promise(resolve => (background.settled = resolve))
        if (background.code) background.send({ type: "leave", atOnce })
        else background.closing = known
        for (const { panel } of background.closing ?? []) background.send({ type: "close", panel })
        return answered
    }
    // One from before it could be asked ends when its chats are closed, and takes everything with it that a session left running in its unit:
    // so it stays as long as there is any.
    mayClose(background, known, atOnce) {
        if (!known.length || known.some(({ session }) => (session ? this.runsIn(background, session) : !atOnce))) return false
        const others = this.besides(background.pid)
        if (others.length && !background.isWaiting) {
            background.isWaiting = true
            Promise.all(others.map(pid => waitForEnd(pid).over)).then(() => {
                background.isWaiting = false
                this.renew(background)
            })
        }
        return others.length === 0
    }
    runsIn(background, session) {
        const holder = this.holders.get(session)
        return holder?.kind === "panel" && parentOf(holder.pid) === background.pid
    }
    // Before the page is served, so that it finds the new ones. One that doesn't answer in time is left as it is.
    async renewAll() {
        const all = [...this.backgrounds.values()].map(background =>
            background.listens().then(
                () => this.renew(background, true),
                () => {},
            ),
        )
        await Promise.race([Promise.all(all), new Promise(resolve => setTimeout(resolve, LONGEST_RENEWAL))])
        this.isServing = true
    }
    left(background, panels) {
        background.hasLeft = true
        background.panels.clear()
        this.backgrounds.delete(keyOf(background.folder))
        background.settled?.()
        for (const { panel, session, state, tiles } of panels) {
            if (session) this.kept.set(session, { state, tiles })
            this.emit({ type: session ? "renewed" : "closed", panel })
        }
    }

    RECEIVE = {
        // One that the service before this one had just begun is heard of only now.
        hello: (_, from) => this.isServing && this.renew(from),
        left: ({ panels }, from) => this.left(from, panels),
        stays: (_, from) => from.settled?.(),
        say: (message, from) => this.say(message, from),
        opened: ({ panel, title, beside }) => this.emit({ type: "opened", panel, url: urlOf(panel), title, beside }),
        gone: (message, from) => !from.closing && this.emit({ ...message, type: "closed" }),
        // Its socket closes in a moment; a chat that is opened now gets a new process.
        ending: (_, from) => (from.closing ? this.left(from, from.closing) : this.backgrounds.delete(keyOf(from.folder))),
    }
    receive(from, message) {
        const handle = this.RECEIVE[message.type] ?? this.emit
        handle(message, from)
    }

    of(panel) {
        return [...this.backgrounds.values()].find(({ panels }) => panels.has(panel))
    }
    list() {
        return [...this.backgrounds.values()].flatMap(({ panels, folder, missing }) =>
            [...panels].map(([panel, known]) => ({ panel, url: urlOf(panel), folder, missing, ...known })),
        )
    }
    tell(panel, message) {
        this.of(panel).send({ ...message, panel })
    }
    // One that is just starting hears it as its first.
    tellAll(message) {
        for (const background of this.backgrounds.values()) background.send(message)
    }
    // While the service is read-only the panels show their sessions and start nothing.
    allow(actions) {
        this.actions = actions
        this.tellAll({ type: "actions", allowed: actions })
    }
}
