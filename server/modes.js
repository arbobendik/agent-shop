// The permission modes that Claude Code knows, the one that allows least first.
export const MODES = ["plan", "default", "dontAsk", "acceptEdits", "auto", "bypassPermissions"]
export const ASKS = "default"
export const isMode = mode => MODES.includes(mode)

const NAMING = "--permission-mode"
const BYPASSES = "--dangerously-skip-permissions"

// Every start line of a session goes through here, so that none leaves the mode to his defaults, which can be to skip all checks:
// whatever it says of the mode is taken out, and one that programs know put in.
export function withMode(args, mode) {
    const others = args.filter((arg, index) => arg !== NAMING && args[index - 1] !== NAMING && !arg.startsWith(`${NAMING}=`) && arg !== BYPASSES)
    return [`${NAMING}=${isMode(mode) ? mode : ASKS}`, ...others]
}
