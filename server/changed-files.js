// What came home from a container and is run here by other programs, such as a hook of git or the settings of a folder, and isn't as it was
// here. The program that carries sessions leaves it aside. The owner is asked before the session goes on here, and only on his yes each
// takes its place. A container has chosen the names and the contents, so every place is looked at again here.
import { link, lstat, readlink, realpath, rename, unlink } from "node:fs/promises"
import { dirname, normalize } from "node:path"

// He can only agree to what he sees; what is beyond it stays aside.
const MOST_SHOWN = 100
const LONGEST_PATH = 300
const RUNS_BY_ITSELF = /\/\.git$|\/\.git\/(?:.+\/)?(?:config|config\.worktree|commondir|hooks)$|\/\.git\/(?:.+\/)?hooks\/|\/\.claude$|\/\.claude\/settings[^/]*\.json$/

const absent = error => ["ENOENT", "ENOTDIR"].includes(error.code) ? null : Promise.reject(error)
// What lies at a path, as far as it tells whether it is still the same; null for nothing. A folder changes whenever something in it does.
const markOf = path => lstat(path).then(found => [found.ino, found.mode, ...found.isDirectory() ? [] : [found.size, found.mtimeMs]].join(" "), absent)
const isPlain = async path => path === normalize(path) && path.startsWith("/") && await realpath(dirname(path)).catch(absent) === dirname(path)
const isWithin = (path, folder) => path.startsWith(`${folder}/`)

async function freeName(path) {
    for (let number = 1; ; number++) {
        const name = `${path}.before-move${number === 1 ? "" : `-${number}`}`
        if (await markOf(name) === null) return name
    }
}

// notice: [{path, aside}] as the program says it, or nothing. Answers null, or {count, files: [{path, aside, target: where it leads when it
// is a link, here: what lies in its place now, before: the name that gets}]}.
export async function changedFiles(notice = []) {
    if (!Array.isArray(notice) || !notice.every(one => [one?.path, one?.aside].every(path => typeof path === "string"))) throw new Error("What came back changed can't be read.")
    if (!notice.length) return null
    return { count: notice.length, files: await Promise.all(notice.slice(0, MOST_SHOWN).map(async ({ path, aside }) => ({
        path, aside, target: await readlink(aside).then(target => target, () => null), here: await markOf(path), before: await freeName(path),
    }))) }
}
const plain = text => text === null ? null : text.replace(/\p{Cc}/gu, " ").slice(0, LONGEST_PATH)
export const shownFiles = ({ count, files }) => ({ count, files: files.map(({ path, aside, target }) => ({ path: plain(path), aside: plain(aside), target: plain(target) })) })

// Puts one in its place, and what lies there beside it. Nothing is ever overwritten. It can be repeated after an interruption. Answers
// whether it is there.
async function take(folder, { path, aside, here, before }) {
    if (!isWithin(path, folder) || isWithin(aside, folder) || !RUNS_BY_ITSELF.test(path.slice(folder.length)) || !await isPlain(path) || !await isPlain(aside)) return false
    const coming = await lstat(aside).catch(absent), now = await markOf(path)
    if (!coming) return now !== here
    // Without moving anything away: from another disk it couldn't be put here in one step.
    if (!coming.isFile() && !coming.isSymbolicLink() || coming.dev !== (await lstat(dirname(path))).dev) return false
    const isThere = coming.nlink > 1 && (await lstat(path).catch(absent))?.ino === coming.ino
    if (!isThere) {
        const isPutAway = here !== null && now === null && await markOf(before) === here
        if (now !== here && !isPutAway) return false
        if (now !== null) {
            if (await markOf(before) !== null) return false
            await rename(path, before)
        }
        // Unlike renaming this fails when something has come there in between.
        const isPut = await link(aside, path).then(() => true, error => error.code === "EEXIST" ? false : Promise.reject(error))
        if (!isPut) return false
    }
    await unlink(aside)
    return true
}
// Answers those that stay aside after all.
export async function takeFiles(folder, files) {
    const left = []
    for (const file of files) if (!await take(folder, file)) left.push(file)
    return left
}
