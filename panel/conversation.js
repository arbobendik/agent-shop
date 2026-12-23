// Between one panel's view and the extension, so that the view is only a window on the session.
// 1. The view asks for the session's process as soon as it opens. That waits until he does something that needs it;
//    until then the conversation comes from its file.
// 2. The extension takes a new view for a fresh start and ends what the old one had open. So a new view gets the
//    running process under the name (channel) it chose, and hears again what it can't read from the file.
import { randomUUID } from "node:crypto"
import { Elsewhere, written } from "./elsewhere.js"
import { follow, sizeOf } from "./follow.js"

// What a process says about itself; the newest of each kind counts.
const STANDING = ["init", "status", "ui_panes", "task_started", "task_progress", "task_updated", "background_tasks_changed"]

// Requests of the extension that wait for his answer; the others only tell the view something.
const QUESTIONS = ["tool_permission_request", "user_dialog_request"]

// What the view asks by itself while it opens; it can wait for the process.
const BY_ITSELF = [
    "engine_ui_state",
    "engine_ui_attach",
    "engine_ui_detach",
    "get_applied_settings",
    "log_event",
    "recommend_extension_offer_check",
]

// Looking at something only the process knows is no reason to start it.
const LOOKING = /^(get|list|read|refresh)_/
const NOT_RUNNING = "Only the running session knows this. It runs again with your next message."
const NOT_WOKEN = "Another process runs this session now."
const READ_ONLY = "The service is read-only for now: nothing is sent and nothing starts."

// The gate's sentence in what the extension says about a process that didn't start.
const SAID_BY_GATE = /session \S+ is held by process .*; not started\./

// What he chooses for the session in the view, and under which name it is kept: [name, value] or null.
function choiceIn({ type, model, settings, mode, userInitiated }) {
    if (type === "set_model") return ["model", model.value]
    if (type === "apply_settings" && typeof settings.effortLevel === "string") return ["effort", settings.effortLevel]
    return type === "set_permission_mode" && userInitiated ? ["mode", mode] : null
}

// Messages of the extension that tell the view which models there are.
const configIn = ({ response, request } = {}) => response?.config ?? request?.config
const carriesModels = message => configIn(message)?.models?.length > 0

// The same with this model among them: one that isn't there, such as an older one, would be shown under the nearest name.
function withModel(envelope, model) {
    const { message } = envelope
    const { models } = configIn(message) ?? {}
    if (!model || !models?.length || models.some(({ value, resolvedModel }) => [value, resolvedModel].includes(model))) return envelope
    const family = /^claude-([a-z]+)-/.exec(model)?.[1]
    const { supportsEffort, supportedEffortLevels } = models.find(({ supportedEffortLevels }) => supportedEffortLevels) ?? {}
    const added = {
        value: model,
        resolvedModel: model,
        // With the name of its family alone the view writes the version behind it.
        displayName: family ? family[0].toUpperCase() + family.slice(1) : model,
        description: "This session's model",
        supportsEffort,
        supportedEffortLevels,
    }
    const part = message.response ? "response" : "request"
    const config = { ...message[part].config, models: [...models, added] }
    return { ...envelope, message: { ...message, [part]: { ...message[part], config } } }
}

const kindOf = message => {
    const { type, subtype, uuid, session_id, ...rest } = message
    return [subtype, rest.task_id, ...Object.keys(rest).sort()].join()
}

class Channel {
    standing = new Map()
    // Pieces of answers that aren't finished, by the subagent they belong to.
    partial = new Map()
    // Finished messages since the newest view asked for the transcript.
    sinceRead = null
    questions = new Map()
    told = new Map()
    busy = false
    // While no process runs: what waits for it, the start itself first.
    asleep = null
    // What was meant for its process, until that says its first word.
    unheard = null
    stopFollowing = null
    // Set while another process runs the session.
    elsewhere = null
    // The permission mode of its process, as that said it last; before its first word the one it is started with.
    mode = null
    // Called with null once the process has said its first word, or with the reason why it never will.
    onHeard = () => {}
    constructor(start) {
        this.id = this.shownAs = start.channelId
        this.session = start.resume
        this.start = start
        this.mode = start.permissionMode ?? null
        this.asleep = [start]
    }
    note(message) {
        if (message.session_id) this.session = message.session_id
        if (message.type === "system" && message.permissionMode) this.mode = message.permissionMode
        // That the view may ask what applies is said anew to each view.
        if (message.type === "system" && STANDING.includes(message.subtype) && !message.connectSnapshot)
            this.standing.set(kindOf(message), message)
        if (message.type === "system" && message.subtype === "init") this.busy = true
        if (message.type === "result") {
            this.busy = false
            this.partial.clear()
        }
        if (message.type === "stream_event") this.notePiece(message)
        else if (message.type !== "system") this.sinceRead?.push(message)
    }
    notePiece(message) {
        const agent = message.parent_tool_use_id
        if (message.event.type === "message_start") this.partial.set(agent, [])
        this.partial.get(agent)?.push(message)
        if (message.event.type === "message_stop") this.partial.delete(agent)
    }
    // An init opens a turn in the view: it is repeated only while one runs.
    story() {
        const standing = [...this.standing.values()].filter(message => this.busy || message.subtype !== "init")
        return [...standing, ...(this.sinceRead ?? []), ...[...this.partial.values()].flat()]
    }
}

export class Conversation {
    channels = new Map()
    // Names of processes given up; what is still said about them isn't meant for the view.
    givenUp = new Set()
    // How far the view has read the session's file.
    readTo = 0
    // His choices that the process hasn't answered yet: request: [channel, name, value].
    choices = new Map()
    // Requests for the transcript of a session that a process runs.
    readsOfLiving = new Set()
    // Messages from outside of the view, by their uuid: whoever sent one hears what became of it, not the view.
    fromOutside = new Set()
    // Whether the view has its list of models. Before that it can't name one, and it adopts a model only once.
    knowsModels = false
    // The session's own model when the view opened, first as a promise, and what tells the view the models, one after the other.
    model = null
    modelRead = Promise.resolve()
    modelsTold = Promise.resolve()
    // holderOf(session): {pid, kind, state} of a process that isn't ours, or null. say(session, text): see elsewhere.js.
    // giveBack(text): puts it into the message box again. moved(session): the view shows another session from now on.
    // sessionOf(): the session the view is about, or null. ownOf(session): {model, effort, mode} it was run with last, or null.
    // chose(session, name, value): see own.js.
    constructor({
        toExtension,
        toView,
        mayAct,
        holderOf = () => null,
        say,
        giveBack,
        moved = () => {},
        sessionOf = () => null,
        ownOf = async () => null,
        chose = () => {},
    }) {
        Object.assign(this, { toExtension, toView, mayAct, holderOf, say, giveBack, moved, sessionOf, ownOf, chose })
    }
    // Whether a process of ours belongs to this panel.
    get runs() {
        return [...this.channels.values()].some(channel => !channel.asleep)
    }
    isLiving(session) {
        return (
            [...this.channels.values()].some(channel => channel.session === session && !channel.asleep) || this.holderOf(session) !== null
        )
    }
    find(shownAs) {
        return [...this.channels.values()].find(channel => channel.shownAs === shownAs)
    }

    fromView(message) {
        const { type, request } = message
        if (type === "launch_claude") return this.launch(message)
        if (request?.type === "init") {
            this.knowsModels = false
            this.modelRead = this.readModel()
        }
        // With a channel named, the extension doesn't take this for a fresh start.
        if (request?.type === "init" && this.runs)
            return this.toExtension({ ...message, channelId: [...this.channels.values()].find(channel => !channel.asleep).id })
        if (request?.type === "get_session_request") {
            this.readTo = sizeOf(request.sessionId)
            if (this.isLiving(request.sessionId)) this.readsOfLiving.add(message.requestId)
            for (const channel of this.channels.values()) if (channel.session === request.sessionId) channel.sinceRead = []
        }
        if (type === "response") for (const channel of this.channels.values()) channel.questions.delete(message.requestId)
        const channel = this.find(message.channelId)
        const choice = type === "request" && channel?.session && choiceIn(request)
        if (choice) this.choices.set(message.requestId, [channel, ...choice])
        if (channel?.asleep) return this.whileAsleep(channel, message)
        if (type === "close_channel") this.channels.delete(channel?.id)
        channel?.unheard?.push(message)
        this.toExtension(channel ? { ...message, channelId: channel.id } : message)
    }

    launch(message) {
        const known = [...this.channels.values()].find(channel => message.resume && channel.session === message.resume)
        if (!known || known.asleep) {
            if (known) this.forget(known)
            const channel = new Channel(message)
            this.channels.set(channel.id, channel)
            // The view shows no text before it knows which plugins change it. Without a process none does.
            this.show(channel, {
                type: "request",
                requestId: channel.id,
                request: { type: "engine_surface_state", available: false, hooked: [] },
            })
            if (channel.session) {
                this.readAlong(channel)
                this.showOwn(channel)
            }
            return
        }
        const running = known
        running.shownAs = message.channelId
        for (const said of running.story()) this.show(running, { type: "io_message", message: said, done: false })
        for (const question of [...running.told.values(), ...running.questions.values()]) this.show(running, question)
        running.sinceRead = null
        this.tellStatus(running, running.mode)
    }

    // Words that reach the session from outside of the view, such as from the simpler one: they wake it as if he had written them
    // here, so that it can ask him, or go to its running process. Answers null once that has them, or the reason why it can't.
    async write(session, cwd, text) {
        const known = () => [...this.channels.values()].find(channel => channel.session === session)
        // Before the view opens there is no channel yet; the view then finds the running process.
        const { mode } = (await this.ownOf(session)) ?? {}
        if (!known()) this.launch({ type: "launch_claude", channelId: randomUUID(), resume: session, cwd, permissionMode: mode })
        if (known().elsewhere?.holder) return NOT_WOKEN
        const channel = known(),
            content = [{ type: "text", text }]
        const message = { type: "user", uuid: randomUUID(), session_id: "", parent_tool_use_id: null, message: { role: "user", content } }
        this.fromOutside.add(message.uuid)
        return new Promise(resolve => {
            channel.onHeard = resolve
            this.fromView({ type: "io_message", channelId: channel.shownAs, message, done: false })
            if (!channel.unheard) resolve(channel.asleep ? NOT_WOKEN : null)
        })
    }
    // The conversation comes from its file while no process of ours runs it.
    readAlong(channel) {
        const tell = said => this.show(channel, { type: "io_message", message: said, done: false })
        const { session } = channel
        channel.elsewhere = new Elsewhere({ session, show: tell, say: text => this.say(session, text), giveBack: this.giveBack })
        channel.stopFollowing = follow(session, this.readTo, said => channel.elsewhere.read(said))
        this.noteHolder(session)
    }
    // Without a process of ours the view would show his defaults. A process says at its start that the view may ask for what
    // applies; the same is said here, and the question answered from the session's own transcript.
    async showOwn(channel) {
        const own = await this.ownOf(channel.session)
        if (!own || !channel.asleep) return
        channel.start.permissionMode = own.mode
        this.tellStatus(channel, own.mode)
    }
    // The view asks for model and effort only when it is told so, and once.
    tellStatus(channel, mode) {
        const status = { type: "system", subtype: "status", session_id: channel.session }
        const tell = more => this.show(channel, { type: "io_message", message: { ...status, ...more }, done: false })
        if (mode) tell({ permissionMode: mode })
        if (this.knowsModels) tell({ connectSnapshot: true })
    }
    async answerOwn(channel, message) {
        const own = await this.ownOf(channel.session)
        const response = { type: "get_applied_settings_response", ...(own?.model && { applied: { model: own.model, effort: own.effort } }) }
        this.show(channel, { type: "response", requestId: message.requestId, response })
    }
    // Who runs the session, or what that process does, has changed.
    noteHolder(session) {
        for (const channel of this.channels.values())
            if (channel.asleep && channel.session === session) channel.elsewhere.set(this.holderOf(session))
    }

    whileAsleep(channel, message) {
        if (message.type === "close_channel") return this.forget(channel)
        if (message.type === "interrupt_claude" && !channel.elsewhere?.holder) return
        if (message.type === "request" && message.request.type === "get_applied_settings" && channel.session)
            return this.answerOwn(channel, message)
        if (message.type === "request" && BY_ITSELF.includes(message.request.type)) return channel.asleep.push(message)
        const { holder } = channel.elsewhere ?? {}
        if (message.type === "request" && LOOKING.test(message.request.type))
            return this.refuse(message.requestId, holder ? channel.elsewhere.refusal() : NOT_RUNNING)
        if (message.type === "request" && holder) {
            channel.elsewhere.note(channel.elsewhere.refusal())
            return this.refuse(message.requestId, channel.elsewhere.refusal())
        }
        if (!this.mayAct()) {
            this.show(channel, { type: "close_channel", error: READ_ONLY })
            return this.forget(channel)
        }
        if (holder) return channel.elsewhere.take(message)
        if (channel.stopFollowing) this.readTo = channel.stopFollowing()
        const waited = channel.asleep
        channel.asleep = null
        channel.unheard = [message]
        // The view goes on calling it by the name it chose; the extension knows only the present one.
        for (const next of [...waited, message]) this.toExtension({ ...next, channelId: channel.id })
    }

    forget(channel) {
        channel.stopFollowing?.()
        this.channels.delete(channel.id)
    }

    refuse(requestId, error) {
        this.toView({ type: "from-extension", message: { type: "response", requestId, response: { type: "error", error } } })
    }
    show(channel, message) {
        this.toView(withModel({ type: "from-extension", message: { ...message, channelId: channel.shownAs } }, this.model))
    }

    fromExtension(envelope) {
        const { message } = envelope
        if (this.givenUp.has(message?.channelId)) return
        const channel = this.channels.get(message?.channelId)
        if (message?.type === "response") this.noteAnswer(message)
        if (message?.type === "cancel_request") for (const other of this.channels.values()) other.questions.delete(message.targetRequestId)
        if (!channel && carriesModels(message)) return this.tellModels(envelope)
        // The view asks an unanswered question of an ended session once more, and sends the answer as a message. A process that
        // lives still waits for the answer itself, and its question is shown anyway.
        if (this.readsOfLiving.delete(message?.requestId))
            return this.toView({ ...envelope, message: { ...message, response: { ...message.response, liveInOtherSurface: true } } })
        if (!channel) return this.toView(envelope)
        if (message.type === "io_message") {
            if (channel.unheard) channel.onHeard(null)
            channel.unheard = null
            channel.note(message.message)
        }
        if (message.type === "close_channel" && message.error && channel.unheard && channel.session)
            return this.goOnWithout(channel, SAID_BY_GATE.exec(message.error)?.[0] ?? message.error)
        if (channel.session) this.moved(channel.session)
        // What stands in the file up to here, the view has seen.
        if (message.message?.type === "result") this.readTo = sizeOf(channel.session)
        if (message.type === "request")
            if (QUESTIONS.includes(message.request.type)) channel.questions.set(message.requestId, message)
            else channel.told.set(message.request.type, message)
        if (message.type === "close_channel") this.channels.delete(channel.id)
        this.show(channel, message)
    }

    noteAnswer({ requestId, response }) {
        const [channel, name, value] = this.choices.get(requestId) ?? []
        this.choices.delete(requestId)
        if (channel && response.type !== "error" && response.success !== false)
            this.chose(channel.session, name, response.applied?.model ?? value)
    }
    async readModel() {
        const session = this.sessionOf()
        this.model = session ? ((await this.ownOf(session))?.model ?? null) : null
    }
    tellModels(envelope) {
        this.modelsTold = this.modelsTold.then(async () => {
            await this.modelRead
            this.toView(withModel(envelope, this.model))
            // With a list from its last run at hand, the extension answers the view with that, which counts for little there, and
            // sends the real one later by itself.
            const { response, request } = envelope.message
            const isReal = request ? request.type === "update_state" : response.type === "get_claude_state_response" && !response.stored
            if (this.knowsModels || !isReal) return
            this.knowsModels = true
            for (const channel of this.channels.values()) {
                if (!channel.asleep) this.tellStatus(channel, null)
                else if (channel.session) this.showOwn(channel)
            }
        })
    }

    // His message was waiting in a process that ended before it read it.
    lost(session) {
        for (const { elsewhere, session: other } of this.channels.values())
            if (other === session && elsewhere?.underway) elsewhere.fail("Not delivered: the session ended before it read this.")
    }
    end() {
        for (const { id, asleep } of this.channels.values()) if (!asleep) this.toExtension({ type: "close_channel", channelId: id })
    }
    // Ends our process of a session, if there is one; the chat goes on from the session's file.
    release(session) {
        const channel = [...this.channels.values()].find(other => other.session === session && !other.asleep)
        if (!channel) return
        this.toExtension({ type: "close_channel", channelId: channel.id })
        this.goOnWithout(channel, "another process has just taken the session.")
    }
    // The chat goes on from the session's file. What a process never heard didn't reach the session.
    goOnWithout(channel, reason) {
        const { session, unheard } = channel
        channel.onHeard(reason)
        this.givenUp.add(channel.id)
        this.channels.delete(channel.id)
        const next = new Channel({ ...channel.start, channelId: randomUUID(), resume: session })
        next.shownAs = channel.shownAs
        this.channels.set(next.id, next)
        if (channel.busy)
            this.show(next, { type: "io_message", message: { type: "result", subtype: "success", session_id: session }, done: false })
        this.readAlong(next)
        const his = (unheard ?? []).filter(
            ({ type, message }) => type === "io_message" && message.type === "user" && !this.fromOutside.has(message.uuid),
        )
        for (const { type, requestId } of unheard ?? []) if (type === "request") this.refuse(requestId, reason)
        if (his.length)
            next.elsewhere.notSent(
                his.map(({ message }) => written(message)),
                `Not delivered: ${reason}`,
            )
    }
}
