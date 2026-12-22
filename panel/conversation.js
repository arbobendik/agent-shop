// Between one panel's view and the extension, so that the view is only a window on the session.
// 1. The view asks for the session's process as soon as it opens. That waits until he does something that needs it;
//    until then the conversation comes from its file.
// 2. The extension takes a new view for a fresh start and ends what the old one had open. So a new view gets the
//    running process under the name (channel) it chose, and hears again what it can't read from the file.
import { follow } from "./follow.js"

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
const READ_ONLY = "The service is read-only for now: nothing is sent and nothing starts."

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
    stopFollowing = null
    constructor(start) {
        this.id = this.shownAs = start.channelId
        this.session = start.resume
        this.asleep = [start]
    }
    note(message) {
        if (message.session_id) this.session = message.session_id
        if (message.type === "system" && STANDING.includes(message.subtype)) this.standing.set(kindOf(message), message)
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
    constructor({ toExtension, toView, mayAct }) {
        Object.assign(this, { toExtension, toView, mayAct })
    }
    // Whether a process of ours belongs to this panel.
    get runs() {
        return [...this.channels.values()].some(channel => !channel.asleep)
    }
    find(shownAs) {
        return [...this.channels.values()].find(channel => channel.shownAs === shownAs)
    }

    fromView(message) {
        const { type, request } = message
        if (type === "launch_claude") return this.launch(message)
        // With a channel named, the extension doesn't take this for a fresh start.
        if (request?.type === "init" && this.runs)
            return this.toExtension({ ...message, channelId: [...this.channels.values()].find(channel => !channel.asleep).id })
        if (request?.type === "get_session_request")
            for (const channel of this.channels.values()) if (channel.session === request.sessionId) channel.sinceRead = []
        if (type === "response") for (const channel of this.channels.values()) channel.questions.delete(message.requestId)
        const channel = this.find(message.channelId)
        if (channel?.asleep) return this.whileAsleep(channel, message)
        if (type === "close_channel") this.channels.delete(channel?.id)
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
            if (channel.session)
                channel.stopFollowing = follow(channel.session, said =>
                    this.show(channel, { type: "io_message", message: said, done: false }),
                )
            return
        }
        const running = known
        running.shownAs = message.channelId
        for (const said of running.story()) this.show(running, { type: "io_message", message: said, done: false })
        for (const question of [...running.told.values(), ...running.questions.values()]) this.show(running, question)
        running.sinceRead = null
    }

    whileAsleep(channel, message) {
        if (message.type === "close_channel") return this.forget(channel)
        if (message.type === "interrupt_claude") return
        if (message.type === "request" && BY_ITSELF.includes(message.request.type)) return channel.asleep.push(message)
        if (message.type === "request" && LOOKING.test(message.request.type))
            return this.toView({
                type: "from-extension",
                message: { type: "response", requestId: message.requestId, response: { type: "error", error: NOT_RUNNING } },
            })
        if (!this.mayAct()) {
            this.show(channel, { type: "close_channel", error: READ_ONLY })
            return this.forget(channel)
        }
        channel.stopFollowing?.()
        const waited = channel.asleep
        channel.asleep = null
        for (const next of [...waited, message]) this.toExtension(next)
    }

    forget(channel) {
        channel.stopFollowing?.()
        this.channels.delete(channel.id)
    }

    show(channel, message) {
        this.toView({ type: "from-extension", message: { ...message, channelId: channel.shownAs } })
    }

    fromExtension(envelope) {
        const { message } = envelope
        const channel = this.channels.get(message?.channelId)
        if (message?.type === "cancel_request") for (const other of this.channels.values()) other.questions.delete(message.targetRequestId)
        if (!channel) return this.toView(envelope)
        if (message.type === "io_message") channel.note(message.message)
        if (message.type === "request")
            if (QUESTIONS.includes(message.request.type)) channel.questions.set(message.requestId, message)
            else channel.told.set(message.request.type, message)
        if (message.type === "close_channel") this.channels.delete(channel.id)
        this.show(channel, message)
    }

    // Ends the process of a session here; answers whether there was one.
    release(session) {
        const channel = [...this.channels.values()].find(other => other.session === session && !other.asleep)
        if (!channel) return false
        this.toExtension({ type: "close_channel", channelId: channel.id })
        this.channels.delete(channel.id)
        return true
    }
}
