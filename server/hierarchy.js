// Who works for whom: the team files, and what was set by hand in hierarchy.json.
import { readdir, readFile, rename, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { attempt } from "./queue.js"
import { parse } from "./tail.js"

export const HIERARCHY_FILE = join(SHOP_HOME, "hierarchy.json")
const MEMBER = /^(\S+)\s+([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s*$/

export const readMembers = text => text.split("\n").map(line => line.match(MEMBER)?.[2]).filter(Boolean)

// {teamsFolder, teams: {file: manager id}, parents: {session id: manager id or null}} becomes {teamsFolder, managers, teamOf} by session id.
// unread: what couldn't be read, so that a missing team isn't taken for none.
export async function readHierarchy() {
    const text = await readFile(HIERARCHY_FILE, "utf8").then(text => text, error => error.code === "ENOENT" ? "{}" : Promise.reject(error))
    const { teamsFolder = null, teams = {}, parents = {} } = await parse(text)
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
    for (const [id, manager] of Object.entries(parents)) managers.set(id, manager)
    return { teamsFolder, managers, teamOf, unread }
}

// Sets by hand who somebody's manager is; undefined takes the entry out. Written beside and renamed.
export async function setParent(id, manager) {
    const hierarchy = await parse(await readFile(HIERARCHY_FILE, "utf8"))
    hierarchy.parents = { ...hierarchy.parents, [id]: manager }
    await writeFile(`${HIERARCHY_FILE}.new`, JSON.stringify(hierarchy, null, 4) + "\n")
    await rename(`${HIERARCHY_FILE}.new`, HIERARCHY_FILE)
}
