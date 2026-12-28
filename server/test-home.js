// A service with another home than the installed one is a test. What it starts must not run as the owner, with his sign-in and on his
// usage limit: it needs a configuration folder of its own and an API on this machine, both named in the settings' environment.
import { userInfo } from "node:os"
import { join, resolve } from "node:path"
import { SHOP_HOME } from "./config.js"

const OWNER = userInfo().homedir // whatever HOME says
const INSTALLED = join(OWNER, ".local/share/agent-shop")
const HERE = ["127.0.0.1", "localhost", "[::1]"]

const isTest = home => resolve(home) !== INSTALLED

// Why nothing may be started with this environment, or null.
export function testDoubt({ CLAUDE_CONFIG_DIR: folder, ANTHROPIC_BASE_URL: address }, home = SHOP_HOME) {
    if (!isTest(home)) return null
    const isOwn = folder && resolve(folder) !== join(OWNER, ".claude"), isHere = URL.canParse(address) && HERE.includes(new URL(address).hostname)
    return isOwn && isHere ? null : `${home} isn't the home of the installed service, so this is a test, and "environment" in its settings.json must name a CLAUDE_CONFIG_DIR of its own and an ANTHROPIC_BASE_URL on this machine.`
}

// What a chat's background process gets of the settings' environment: nothing, as the owner's VSCodium wouldn't have it either; but in a
// test these two, so that no chat in it runs as the owner.
export const forChats = ({ CLAUDE_CONFIG_DIR, ANTHROPIC_BASE_URL }, home = SHOP_HOME) => isTest(home) ? { CLAUDE_CONFIG_DIR, ANTHROPIC_BASE_URL } : {}
