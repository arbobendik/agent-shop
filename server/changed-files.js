// What came home from a container and is run here by other programs, such as a hook of git or the settings of a folder, and isn't as it was
// here, or was removed there. The program that carries sessions leaves it aside. The owner is asked before the session goes on here, and
// only on his yes each takes its place. A container has chosen the names and the contents, so every place is looked at again here.
import { link, lstat, readlink, realpath, rename, unlink } from "node:fs/promises"
import { dirname, normalize } from "node:path"

// He can only agree to what he sees; what is beyond it stays aside.
const MOST_SHOWN = 100
const LONGEST_PATH = 300

const absent = error => ["ENOENT", "ENOTDIR"].includes(error.code) ? null : Promise.reject(error)
// What lies at a path, as far as it tells whether it is still the same; null for nothing. A folder changes whenever something in it does.
const markOf = path => lstat(path).then(found => [found.ino, found.mode, ...found.isDirectory() ? [] : [found.size, found.mtimeMs]].join(" "), absent)
const isWithin = (path, folder) => path.startsWith(`${folder}/`)
// Inside the folder, and no link on the way leads out of it.
const isInside = async (path, folder) => path === normalize(path) && isWithin(path, folder) && isWithin(`${await realpath(dirname(path)).catch(absent)}/`, await realpath(folder))

async function freeName(path) {
    for (let number = 1; ; number++) {
        const name = `${path}.before-move${number === 1 ? "" : `-${number}`}`
        if (await markOf(name) === null) return name
    }
}

// notice: [{path, aside: null when it was removed there}] as the program says it, or nothing. Answers null, or {count, files: [{path,
// aside, target: where it leads when it is a link, here: what lies in its place now, before: the name that gets}]}.
export async function changedFiles(notice = []) {
    if (!Array.isArray(notice) || !notice.every(one => typeof one?.path === "string" && (one.aside === null || typeof one.aside === "string"))) throw new Error("What came back changed can't be read.")
    if (!notice.length) return null
    return { count: notice.length, files: await Promise.all(notice.slice(0, MOST_SHOWN).map(async ({ path, aside }) => ({
        path, aside, target: aside === null ? null : await readlink(aside).then(target => target, () => null), here: await markOf(path), before: await freeName(path),
    }))) }
}
const plain = text => text === null ? null : text.replace(/\p{Cc}/gu, " ").slice(0, LONGEST_PATH)
export const shownFiles = ({ count, files }) => ({ count, files: files.map(({ path, aside, target }) => ({ path: plain(path), aside: plain(aside), target: plain(target) })) })

// Whether its place is free then. It stays when it isn't what it was when he was asked any more.
async function putAway(path, { here, now, before }) {
    const kept = await markOf(before)
    if (now === null) return here === null || kept === here
    if (now !== here || kept !== null) return false
    await rename(path, before)
    return true
}
// Puts one in its place, and what lies there beside it. Nothing is ever overwritten. It can be repeated after an interruption. Answers
// whether it is there.
async function take(folder, { path, aside, here, before }) {
    if (!await isInside(path, folder)) return false
    const now = await markOf(path)
    if (aside === null) return putAway(path, { here, now, before })
    if (isWithin(aside, folder) || aside !== normalize(aside) || await realpath(dirname(aside)).catch(absent) !== dirname(aside)) return false
    const coming = await lstat(aside).catch(absent)
    if (!coming) return now !== here
    // Without moving anything away: from another disk it couldn't be put here in one step.
    if (!coming.isFile() && !coming.isSymbolicLink() || coming.dev !== (await lstat(dirname(path))).dev) return false
    const isThere = coming.nlink > 1 && (await lstat(path).catch(absent))?.ino === coming.ino
    if (!isThere) {
        if (!await putAway(path, { here, now, before })) return false
        // Unlike renaming this fails when something has come there in between.
        const isPut = await link(aside, path).then(() => true, error => error.code === "EEXIST" ? false : Promise.reject(error))
        if (!isPut) return false
    }
    await unlink(aside)
    return true
}
// Answers those that stay as they are after all.
export async function takeFiles(folder, files) {
    const left = []
    for (const file of files) if (!await take(folder, file)) left.push(file)
    return left
}

const some = (all, words, nameOf) => all.length ? ` ${words} ${plain(nameOf(all[0]))}${all.length > 1 ? ` and ${all.length - 1} more` : ""}.` : ""
// What the last line of the move says about them. left: those that stayed as they are.
export function whatBecame({ count, files }, left) {
    const isLeft = ({ path }) => left.some(other => other.path === path), taken = files.filter(file => !isLeft(file) && file.here !== null)
    return some(taken.filter(({ aside }) => aside !== null), "What was here before is kept as", ({ before }) => before)
        + some(taken.filter(({ aside }) => aside === null), "Gone here as it was removed there, but kept as", ({ before }) => before)
        + some(left.filter(({ aside }) => aside !== null), "Changed there, and left aside:", ({ aside }) => aside)
        + some(left.filter(({ aside }) => aside === null), "Removed there, but left here:", ({ path }) => path)
        + (count > files.length ? ` ${count - files.length} more weren't asked about and stay as they are.` : "")
}
