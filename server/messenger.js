// Sessions that skip permission checks take messages only from sessions that do the same. So a short-lived real session,
// started through the gate, sends the one message with Claude Code's own SendMessage tool.
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { MESSENGER_FOLDER } from "./config.js"
import { startSession } from "./gate.js"
import { waitForEnd } from "./processes.js"
import { environment } from "./sessions.js"
import { parse } from "./tail.js"

const HOOK = join(import.meta.dirname, "messenger-hook.js")
const PROMPT = "Call SendMessage once, with to \"x\", summary \"x\" and message \"x\"; the real values are filled in. Then answer with the word done."

// Answers what the tool said about the message.
export async function sendThroughMessenger(socket, message, summary) {
    const id = randomUUID(), file = join(MESSENGER_FOLDER, id)
    await mkdir(MESSENGER_FOLDER, { recursive: true, mode: 0o700 })
    await writeFile(file, JSON.stringify({ to: `uds:${socket}`, message, summary }), { mode: 0o600 })
    const hooks = { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `${process.execPath} ${HOOK}` }] }] }
    const { pid, log, prompt } = await startSession({
        id, folder: MESSENGER_FOLDER, model: "claude-haiku-5-5", effort: "low", mode: "bypassPermissions", prompt: PROMPT, resume: false,
        environment: { ...environment, AGENT_SHOP_MESSAGE: file }, settings: { hooks },
        more: ["--no-session-persistence", "--tools", "SendMessage", "--strict-mcp-config", "--disable-slash-commands",
            "--system-prompt", "You pass on one message.", "--output-format", "stream-json", "--verbose"],
    })
    await waitForEnd(pid).over
    const lines = await Promise.all((await readFile(log, "utf8")).split("\n").filter(Boolean).map(line => parse(line).then(value => value, () => null)))
    await rm(file)
    await rm(`${file}.sent`, { force: true })
    const result = lines.flatMap(line => line?.type === "user" && Array.isArray(line.message.content) ? line.message.content : []).find(part => part.type === "tool_result")
    const failed = !result || Boolean(result.is_error)
    if (!failed) await Promise.all([log, prompt].map(file => rm(file)))
    return { said: result ? JSON.stringify(result.content) : null, failed }
}
