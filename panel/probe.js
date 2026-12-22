// Before any session runs, the extension starts a program only to ask it for models, commands and account. That one
// would appear as a session of its own each time a chat is looked at. So these questions are answered from what a real
// session said last; only without any such answer yet the program runs.
import { join } from "node:path"
import { createInterface } from "node:readline"
import { Memory } from "./memory.js"

const LAST = "last"
const memory = home => new Memory(join(home, "panel", "remembered.json"))

// What the extension just told a view, if it contains such an answer.
export function remember(home, folder, message) {
    const config = message?.response?.type === "get_claude_state_response" ? message.response.config : message?.request?.config
    const settings = message?.request?.state?.claudeSettings
    if (!config) return
    const answers = { initialize: config, get_settings: settings }
    for (const key of [folder, LAST]) memory(home).update(key, answers)
}

export const recall = (home, folder) => memory(home).get(folder) ?? memory(home).get(LAST)

export async function answerProbe(answers) {
    for await (const line of createInterface({ input: process.stdin })) {
        const { type, request_id, request } = JSON.parse(line)
        if (type !== "control_request") continue
        const response = answers[request.subtype]
        const result = response ? { subtype: "success", response } : { subtype: "error", error: "Not known before the session runs" }
        console.log(JSON.stringify({ type: "control_response", response: { ...result, request_id } }))
    }
}
