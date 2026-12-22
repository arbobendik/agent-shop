// The service's side of the panels. Every folder with a panel has one background process (host.js), from its first
// panel to its last.
import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { Background } from "./background.js"
import { installedExtension } from "./extension.js"
import { Parcels } from "./parcels.js"
import { parentOf } from "./process.js"
import { SOCKETS, startUnit } from "./unit.js"
import { FRAMES_PORT } from "../server/config.js"
import { deliver } from "../server/messages.js"
import { allowed } from "../server/sessions.js"

const keyOf = folder => createHash("sha256").update(folder).digest("hex").slice(0, 16)
const urlOf = panel => `http://127.0.0.1:${FRAMES_PORT}/panel/${panel}`

export class Panels {
    backgrounds = new Map() // key of the folder: Background
    holders = new Map() // session: {pid, kind, state} of the process that runs it
    actions = false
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
    }

    // {panel, url}. A session with a panel keeps that one.
    async open({ session, folder }) {
        const key = keyOf(folder)
        const holder = this.holders.get(session)
        if (holder?.kind === "panel") await this.backgrounds.get(key)?.listens()
        const owner = holder && [...this.backgrounds.values()].find(({ pid }) => pid && pid === parentOf(holder.pid))
        const background = owner ?? this.backgrounds.get(key) ?? this.start(folder)
        const panel = await background.open(session)
        return { panel, url: urlOf(panel) }
    }
    async say({ request, session, text }, from) {
        const outcome = await deliver(session, text, { his: true, wanted: () => allowed.chat }).then(
            result => result,
            error => ({ error: `Not delivered: ${error.message}` }),
        )
        from.send({ type: "said", request, outcome })
    }

    RECEIVE = {
        hello: () => {},
        say: (message, from) => this.say(message, from),
        opened: ({ panel, title, beside }) => this.emit({ type: "opened", panel, url: urlOf(panel), title, beside }),
        gone: message => this.emit({ ...message, type: "closed" }),
        // Its socket closes in a moment; a chat that is opened now gets a new process.
        ending: (_, from) => this.backgrounds.delete(keyOf(from.folder)),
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
