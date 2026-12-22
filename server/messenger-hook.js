// Runs before every tool call of the messenger. Its one message is put in here, word for word, so that it never passes
// through the model; a second one is refused.
import { readFile, writeFile } from "node:fs/promises"

const FILE = process.env.AGENT_SHOP_MESSAGE
const decide = more => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...more } }))

const first = await writeFile(`${FILE}.sent`, "", { flag: "wx" }).then(() => true, () => false)
if (first) decide({ permissionDecision: "allow", updatedInput: JSON.parse(await readFile(FILE, "utf8")) })
else decide({ permissionDecision: "deny", permissionDecisionReason: "The message is already sent. Stop here." })
