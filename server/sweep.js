// Goes through a file or folder to delete it, or only to say what would go: both are the same walk. Every step starts
// from an open folder (/proc/self/fd), so no link and no exchanged folder can lead it to another place.
import { constants, lstat, open, readdir, readlink, rmdir, unlink } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

const FOLDER = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const BARE_REPOSITORY = ["HEAD", "objects", "refs"]
const inside = (handle, name = "") => join(`/proc/self/fd/${handle.fd}`, name)
const ifThere = promise => promise.then(value => value, error => error.code === "ENOENT" ? null : Promise.reject(error))

async function withHandle(handle, job) {
    const outcome = await job(handle).then(value => ({ value }), error => ({ error }))
    await handle.close()
    if (outcome.error) throw outcome.error
    return outcome.value
}

// rules: {act, keepCheckouts, keep(path): reason or null}. Adds to found: {entries, bytes, links, kept}. A link goes as a link:
// what it leads to is never opened.
// Answers whether the entry is gone, or would be.
async function sweepEntry(parent, name, path, device, rules, found) {
    const place = inside(parent, name), stat = await ifThere(lstat(place))
    if (!stat) return true
    const stay = reason => {
        found.kept.push({ path, reason })
        return false
    }
    if (stat.dev !== device) return stay("It lies on another file system.")
    const reason = rules.keep(path)
    if (reason) return stay(reason)
    if (!stat.isDirectory()) {
        found.entries++
        if (stat.isSymbolicLink()) found.links++
        else found.bytes += stat.size
        if (rules.act) await ifThere(unlink(place))
        return true
    }
    return withHandle(await open(place, FOLDER), async folder => {
        const names = await readdir(inside(folder))
        if (rules.keepCheckouts && (names.includes(".git") || BARE_REPOSITORY.every(part => names.includes(part)))) return stay("It is a git checkout.")
        let empty = true
        for (const child of names) if (!await sweepEntry(folder, child, join(path, child), device, rules, found)) empty = false
        if (empty) found.entries++
        if (empty && rules.act) await ifThere(rmdir(place))
        return empty
    })
}

// {entries and links: how many go, bytes, kept: [{path, reason}]}, or null when there is nothing at this path.
export async function sweep(path, { act = false, keepOwnLink = false, keepCheckouts = false, keep = () => null } = {}) {
    const folder = dirname(path), handle = await ifThere(open(folder, FOLDER))
    if (!handle) return null
    return withHandle(handle, async () => {
        if (await readlink(inside(handle)) !== folder) throw new Error(`${folder} is reached through a link; nothing there is touched.`)
        const stat = await ifThere(lstat(inside(handle, basename(path))))
        if (!stat) return null
        const found = { entries: 0, bytes: 0, links: 0, kept: [] }
        if (keepOwnLink && stat.isSymbolicLink()) return { ...found, kept: [{ path, reason: "It is a link to another place." }] }
        await sweepEntry(handle, basename(path), path, (await handle.stat()).dev, { act, keepCheckouts, keep }, found)
        return found
    })
}
