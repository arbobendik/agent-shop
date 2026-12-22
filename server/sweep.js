// Goes through a file or folder to delete it, or only to say what would go: both are the same walk. Every step starts
// from an open folder (/proc/self/fd), so no link and no exchanged folder can lead it to another place. What can't be
// answered for certain makes an entry stay, with the reason.
import { access, constants, lstat, open, readdir, readFile, readlink, rmdir, unlink } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

const FOLDER = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const BARE_REPOSITORY = ["HEAD", "objects", "refs"]
const NOT_UTF8 = "\uFFFD"
export const ADDED = "Something was added to it meanwhile."
const REFUSALS = {
    EACCES: "The rights to it are missing.", EPERM: "It is protected against every change (chattr), which only root can undo.",
    EROFS: "It lies on a file system that can only be read.", ENOSPC: "The disk is so full that nothing can be deleted there.", EBUSY: "It is in use, probably as a mount.",
    ENOTEMPTY: ADDED, ENOTDIR: "It was exchanged meanwhile.", ELOOP: "It was exchanged for a link meanwhile.",
}
const NOT_OURS = "It belongs to another user, and the rights to change it are missing."
const NOT_IN_SHARED = "It belongs to another user, in a folder where everybody deletes only what is his own."
const OWNER_WRITES = 0o200
const STICKY = 0o1000
const US = process.getuid()
// What the file system refused although nothing had shown it before, by path: {ino, ctimeMs, reason}. The next list says it.
const refused = new Map()
const THROUGH_LINK = "Its folder is reached through a link."
const inside = (handle, name = "") => join(`/proc/self/fd/${handle.fd}`, name)
const ifThere = promise => promise.then(value => value, error => error.code === "ENOENT" ? null : Promise.reject(error))

async function withHandle(handle, job) {
    const outcome = await job(handle).then(value => ({ value }), error => ({ error }))
    await handle.close()
    if (outcome.error) throw outcome.error
    return outcome.value
}

// A folder of the same disk can be mounted at a second place; only the number of the mount tells the two apart.
const mountOf = async handle => (await readFile(`/proc/self/fdinfo/${handle.fd}`, "utf8")).match(/^mnt_id:\s*(\d+)$/m)?.[1] ?? null
const mountPoints = async () => new Set((await readFile("/proc/self/mountinfo", "utf8")).split("\n").filter(Boolean)
    .map(line => line.split(" ")[4].replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)))))

// Whether something can be taken out of an open folder: {handle, blocked: why nothing can, or null, mayGo(stat of the entry): why this
// one can't, or null, open(): called before the first thing goes, close(): when the folder stays}. opens: a folder of his own that
// only lacks the right to write gets it for that, through the handle.
async function exitOf(handle, opens) {
    const stat = await handle.stat(), isHis = stat.uid === US
    const codeOf = right => access(inside(handle), right).then(() => null, ({ code }) => code)
    const canEnter = await codeOf(constants.X_OK) === null, code = canEnter ? await codeOf(constants.W_OK) : "EACCES"
    const isLocked = canEnter && code === "EACCES" && isHis && opens && !(stat.mode & OWNER_WRITES)
    const blocked = !code || isLocked ? null : isHis ? REFUSALS[code] ?? `The file system refuses: ${code}.` : NOT_OURS
    const isShared = Boolean(stat.mode & STICKY) && !isHis && US !== 0
    let isOpen = false
    return {
        handle, blocked,
        mayGo: entry => blocked ?? (isShared && entry.uid !== US ? NOT_IN_SHARED : null),
        async open() {
            if (isLocked && !isOpen) await handle.chmod(stat.mode & 0o7777 | OWNER_WRITES)
            isOpen = true
        },
        close: async () => void (isLocked && isOpen && await handle.chmod(stat.mode & 0o7777)),
    }
}

// rules: {act, opens, keepCheckouts, keep(path, stat): reason or null}. Adds to found: {entries, bytes, links, kept}. A link goes as a link:
// what it leads to is never opened.
// Answers whether the entry is gone, or would be.
async function sweepEntry(parent, name, path, from, rules, found) {
    const stay = reason => {
        found.kept.push({ path, reason })
        return false
    }
    if (name.includes(NOT_UTF8)) return stay("Its name can't be read.")
    // What the file system refuses costs this entry only. Any other failure ends the walk.
    let seen = null
    return walk().catch(error => {
        if (!error.syscall) throw error
        const reason = REFUSALS[error.code] ?? `The file system refuses: ${error.code}.`
        if (rules.act && error.code === "EPERM" && seen) refused.set(path, { ino: seen.ino, ctimeMs: seen.ctimeMs, reason })
        return stay(reason)
    })

    async function walk() {
        const place = inside(parent.handle, name), stat = seen = await ifThere(lstat(place))
        if (!stat) return true
        if (stat.dev !== from.device) return stay("It lies on another file system.")
        if (from.mounts.has(path)) return stay("Another place is mounted here.")
        const before = refused.get(path), isRefused = before?.ino === stat.ino && before.ctimeMs === stat.ctimeMs
        const reason = rules.keep(path, stat) ?? parent.mayGo(stat) ?? (isRefused ? before.reason : null)
        if (reason) return stay(reason)
        if (stat.isDirectory()) return withHandle(await open(place, FOLDER), folder => walkFolder(folder, place))
        await rules.act?.(found)
        if (rules.act) await parent.open()
        if (rules.act) await ifThere(unlink(place))
        found.entries++
        if (stat.isSymbolicLink()) found.links++
        else found.bytes += stat.size
        return true
    }

    async function walkFolder(folder, place) {
        if (await mountOf(folder) !== from.mount) return stay("Another place is mounted here.")
        const names = await readdir(inside(folder))
        if (rules.keepCheckouts && (names.includes(".git") || BARE_REPOSITORY.every(part => names.includes(part)))) return stay("It is a git checkout.")
        const exit = await exitOf(folder, rules.opens)
        if (names.length && exit.blocked) return stay(exit.blocked)
        const empty = async () => {
            let isEmpty = true
            for (const child of names) if (!await sweepEntry(exit, child, join(path, child), from, rules, found)) isEmpty = false
            if (!isEmpty) return false
            await rules.act?.(found)
            if (rules.act) await parent.open()
            if (rules.act) await ifThere(rmdir(place))
            found.entries++
            return true
        }
        const outcome = await empty().then(isGone => ({ isGone }), error => ({ error }))
        if (!outcome.isGone) await exit.close()
        if (outcome.error) throw outcome.error
        return outcome.isGone
    }
}

// {entries and links: how many go, bytes, kept: [{path, reason}]}, or null when there is nothing at this path. act: missing for
// a list, otherwise called before every single removal with what went so far; it stops the walk by throwing. opens: folders of his own inside that lack only
// the right to write get it.
export async function sweep(path, { act = null, opens = false, keepOwnLink = false, keepCheckouts = false, keep = () => null } = {}) {
    const folder = dirname(path), found = { entries: 0, bytes: 0, links: 0, kept: [] }
    const stays = reason => ({ ...found, kept: [{ path, reason }] })
    const missing = await lstat(path).then(() => false, error => ["ENOENT", "ENOTDIR"].includes(error.code))
    if (missing) return null
    const { handle, code } = await open(folder, FOLDER).then(handle => ({ handle }), ({ code }) => ({ code }))
    if (!handle) return stays(["ELOOP", "ENOTDIR"].includes(code) ? THROUGH_LINK : REFUSALS[code] ?? `Its folder can't be opened: ${code}.`)
    return withHandle(handle, async () => {
        if (await readlink(inside(handle)) !== folder) return stays(THROUGH_LINK)
        if (keepOwnLink && (await ifThere(lstat(inside(handle, basename(path)))))?.isSymbolicLink()) return stays("It is a link to another place.")
        const mount = await mountOf(handle), mounts = await mountPoints().catch(() => null)
        if (!mount || !mounts) return stays("The system doesn't say what is mounted here.")
        // The folder around it isn't what is deleted: its rights stay as they are.
        await sweepEntry(await exitOf(handle, false), basename(path), path, { device: (await handle.stat()).dev, mount, mounts }, { act, opens, keepCheckouts, keep }, found)
        return found
    })
}
