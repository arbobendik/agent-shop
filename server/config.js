import { homedir, userInfo } from "node:os"
import { join } from "node:path"

export const PORT = Number(process.env.AGENT_SHOP_PORT ?? 9000)
export const FRAMES_PORT = PORT + 1
export const SHOP_HOME = process.env.AGENT_SHOP_HOME ?? join(homedir(), ".local/share/agent-shop")
// Claude Code names a session after its folder: the receiver reads from whom the message really is.
export const MESSENGER_FOLDER = join(SHOP_HOME, `${userInfo().username}-via-agent-shop`)
export const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
export const CLAUDE_PROGRAM = process.env.AGENT_SHOP_CLAUDE ?? "/opt/claude-code/bin/claude"
