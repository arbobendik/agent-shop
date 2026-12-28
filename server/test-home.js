// A service with another home than the installed one is a test. What it starts must not run as the owner, with his sign-in and on his
// usage limit: it needs a configuration folder of its own and an API on this machine, both named in the settings' environment. Asked
// before every start of a program, because all of it can change while the service runs.
import { existsSync, realpathSync, statSync } from "node:fs"
import { userInfo } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { CLAUDE_HOME, SHOP_HOME } from "./config.js"

const OWNER = userInfo().homedir // whatever HOME says
const INSTALLED = join(OWNER, ".local/share/agent-shop")
const APP = join(INSTALLED, "app")
const HIS = join(OWNER, ".claude")
const LINKS = ["projects", "sessions"]
export const EDITOR_SETTINGS = ".config/VSCodium/User/settings.json"
const HERE = ["127.0.0.1", "localhost", "[::1]"]
const NEEDS = `"environment" in its settings.json must name a CLAUDE_CONFIG_DIR of its own, a whole path that exists, and an ANTHROPIC_BASE_URL on this machine.`

const isInstalled = home => resolve(home) === INSTALLED || isSame(home, INSTALLED)
const isTest = home => !isInstalled(home)
const why = (home, needs) => `${home} isn't the home of the installed service, so this is a test, and ${needs}`

// By what they are and not by their names: a folder has many.
function isSame(one, other) {
    const [a, b] = [one, other].map(path => existsSync(path) ? statSync(path) : null)
    return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino
}
const isWithin = (path, folder) => isSame(path, folder) || dirname(path) !== path && isWithin(dirname(path), folder)
const isInside = path => existsSync(path) && isWithin(realpathSync(path), HIS)
// Neither his folder nor one in it, nor one that has it inside, and what lies there isn't his by a link.
const isOwn = folder => typeof folder === "string" && isAbsolute(folder) && existsSync(folder) && !(existsSync(HIS) && isWithin(realpathSync(HIS), folder))
    && ![folder, ...LINKS.map(name => join(folder, name))].some(isInside)

// Of this very code, looked at once: an update puts another folder in the place of this one while it runs.
const CODE = dirname(import.meta.dirname)
export const isInstalledCode = code => code === APP || isSame(code, APP)
const IS_INSTALLED_CODE = isInstalledCode(CODE)
// A test that forgets its AGENT_SHOP_HOME would have the installed one: the owner's sessions, his open jobs and his settings.
export const homeDoubt = (home = SHOP_HOME, isInstalledCode = IS_INSTALLED_CODE) => isInstalled(home) && !isInstalledCode
    ? `${home} is the home of the installed service, and ${CODE} isn't its code. A test needs an AGENT_SHOP_HOME of its own.` : null

// Why nothing may be started with this environment, or null.
export function testDoubt({ CLAUDE_CONFIG_DIR: folder, ANTHROPIC_BASE_URL: address } = {}, home = SHOP_HOME, isInstalledCode = IS_INSTALLED_CODE) {
    if (!isTest(home)) return homeDoubt(home, isInstalledCode)
    return isOwn(folder) && URL.canParse(address) && HERE.includes(new URL(address).hostname) ? null : why(home, NEEDS)
}

// Why a service can't run with this environment in its settings, or null. It shows the sessions of its own configuration folder, and its buttons act on them:
// in a test these must never be the owner's.
function serviceDoubt(environment) {
    if (!isTest(SHOP_HOME)) return homeDoubt()
    return testDoubt(environment) ?? (isSame(CLAUDE_HOME, environment.CLAUDE_CONFIG_DIR) ? null : why(SHOP_HOME, `it must itself run with the CLAUDE_CONFIG_DIR that its settings name, not with ${CLAUDE_HOME}.`))
}
export const endIfDoubtful = environment => endFor(serviceDoubt(environment))
export function endFor(doubt) {
    if (!doubt) return
    console.error(`agent-shop doesn't run: ${doubt}`)
    process.exit(1)
}

// What a chat's background process gets of the settings' environment: nothing, as the owner's VSCodium wouldn't have it either; but in a
// test these two, so that no chat in it runs as the owner.
export const forChats = (environment, home = SHOP_HOME) => Object.fromEntries(["CLAUDE_CONFIG_DIR", "ANTHROPIC_BASE_URL"].filter(name => isTest(home) && environment[name]).map(name => [name, environment[name]]))

// The settings of VSCodium to read. In a test the owner's are left alone, whose wrapper program names an API itself, after every look at
// the environment: there is no such file then.
export const editorFile = (file, home = SHOP_HOME) => isTest(home) && isSame(file, join(OWNER, EDITOR_SETTINGS)) ? join(home, "no-editor-settings.json") : file
