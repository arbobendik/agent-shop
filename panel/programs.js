// Opens a program on his desktop, only when he has clicked for it. Each runs in a unit of its own and outlives the chat.
import { execFile } from "node:child_process"

// Answers null, or a sentence when it couldn't be opened.
const open = (...command) =>
    new Promise(resolve =>
        execFile("systemd-run", ["--user", "--quiet", "--collect", "--expand-environment=no", "--", ...command], error =>
            resolve(error ? `${command[0]} can't be opened: ${error.message}` : null),
        ),
    )

export const openTerminal = (folder, command) =>
    open("konsole", "--workdir", folder, "-e", process.env.SHELL, "-ic", `${command}; exec ${process.env.SHELL}`)
export const openEditor = (path, line) => open("codium", "--goto", `${path}:${line}`)

// entry: the .desktop file of the program that shows this file.
export const openWith = (entry, path) => open("gio", "launch", entry, path)
