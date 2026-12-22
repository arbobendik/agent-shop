// Goes through a file or folder to delete it, or only to say what would go: both are the same walk. Every step starts
// from an open folder (/proc/self/fd), so no link and no exchanged folder can lead it to another place. What can't be
// answered for certain makes an entry stay, with the reason.
import { constants, lstat, open, readdir, readFile, readlink, rmdir, unlink } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

const FOLDER = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const BARE_REPOSITORY = ["HEAD", "objects", "refs"]
const NOT_UTF8 = "\uFFFD"
const REFUSALS = {
    EACCES: "The rights to it are missing.", EPERM: "The rights to it are missing.", EBUSY: "It is in use, probably as a mount.",
    ENOTEMPTY: "Something was added to it meanwhile.", ENOTDIR: "It was exchanged meanwhile.", ELOOP: "It was exchanged for a link meanwhile.",
}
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

// rules: {act, keepCheckouts, keep(path, stat): reason or null}. Adds to found: {entries, bytes, links, kept}. A link goes as a link:
// what it leads to is never opened.
// Answers whether the entry is gone, or would be.
async function sweepEntry(parent, name, path, from, rules, found) {
    const stay = reason => {
        found.kept.push({ path, reason })
        return false
    }
    if (name.includes(NOT_UTF8)) return stay("Its name can't be read.")
    // What the file system refuses costs this entry only. Any other failure ends the walk.
    return walk().catch(error => error.syscall ? stay(REFUSALS[error.code] ?? `The file system refuses: ${error.code}.`) : Promise.reject(error))

    async function walk() {
        const place = inside(parent, name), stat = await ifThere(lstat(place))
        if (!stat) return true
        if (stat.dev !== from.device) return stay("It lies on another file system.")
        if (from.mounts.has(path)) return stay("Another place is mounted here.")
        const reason = rules.keep(path, stat)
        if (reason) return stay(reason)
        if (stat.isDirectory()) return withHandle(await open(place, FOLDER), folder => walkFolder(folder, place))
        await rules.act?.()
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
        let empty = true
        for (const child of names) if (!await sweepEntry(folder, child, join(path, child), from, rules, found)) empty = false
        if (!empty) return false
        await rules.act?.()
        if (rules.act) await ifThere(rmdir(place))
        found.entries++
        return true
    }
}

// {entries and links: how many go, bytes, kept: [{path, reason}]}, or null when there is nothing at this path. act: missing for
// a list, otherwise called before every single removal; it stops the walk by throwing.
export async function sweep(path, { act = null, keepOwnLink = false, keepCheckouts = false, keep = () => null } = {}) {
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
        await sweepEntry(handle, basename(path), path, { device: (await handle.stat()).dev, mount, mounts }, { act, keepCheckouts, keep }, found)
        return found
    })
}
