// Who works for whom: the team files, and what was set by hand in hierarchy.json.
import { readdir, readFile, rename, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { attempt } from "./queue.js"
import { parse } from "./tail.js"

export const HIERARCHY_FILE = join(SHOP_HOME, "hierarchy.json")
const MEMBER = /^(\S+)\s+([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s*$/

export const readMembers = text => text.split("\n").map(line => line.match(MEMBER)?.[2]).filter(Boolean)

// Whether somebody is above, or is, this session.
export function isAbove(id, session, managerOf) {
    for (let above = session, seen = new Set(); above && !seen.has(above); above = managerOf(above)) {
        if (above === id) return true
        seen.add(above)
    }
    return false
}

// Without the file nothing is set yet.
const readText = () => readFile(HIERARCHY_FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "{}" : Promise.reject(error))

// {teamsFolder, teams: {file: manager id}, parents: {session id: manager id or null}} becomes {teamsFolder, parents, managers, teamOf} by
// session id; parents: set by hand, managers: by the team files.
// unread: what couldn't be read, so that a missing team isn't taken for none.
export async function readHierarchy() {
    const { teamsFolder = null, teams = {}, parents = {} } = await parse(await readText())
    const managers = new Map(), teamOf = new Map(), unread = []
    const present = teamsFolder ? await attempt(`Folder of the teams ${teamsFolder}`, () => readdir(teamsFolder)) : []
    if (!present) unread.push(teamsFolder)
    for (const [file, manager] of Object.entries(teams).filter(([file]) => present?.includes(file))) {
        const text = await attempt(`Team file ${file}`, () => readFile(join(teamsFolder, file), "utf8"))
        if (text === null) unread.push(file)
        for (const id of readMembers(text ?? "")) {
            managers.set(id, manager)
            teamOf.set(id, basename(file, ".txt"))
        }
    }
    return { teamsFolder, parents: new Map(Object.entries(parents)), managers, teamOf, unread }
}

// Written beside and renamed, one change after the other.
let last = Promise.resolve()
const change = edit => {
    const result = last.then(() => writeChange(edit))
    last = result.catch(() => {})
    return result
}

async function writeChange(edit) {
    const hierarchy = await parse(await readText())
    await edit(hierarchy)
    await writeFile(`${HIERARCHY_FILE}.new`, JSON.stringify(hierarchy, null, 4) + "\n")
    await rename(`${HIERARCHY_FILE}.new`, HIERARCHY_FILE)
}

// Sets by hand who somebody's manager is; undefined takes the entry out. check(hierarchy) sees the state directly before and
// refuses by throwing.
export const setParent = (id, manager, check = () => {}) => change(async hierarchy => {
    check(await readHierarchy())
    hierarchy.parents = { ...hierarchy.parents, [id]: manager }
})

// Everybody below one session is below another from now on.
export const replaceManager = (before, after) => change(hierarchy => {
    for (const list of [hierarchy.teams ?? {}, hierarchy.parents ?? {}])
        for (const [name, manager] of Object.entries(list)) if (manager === before) list[name] = after
})
