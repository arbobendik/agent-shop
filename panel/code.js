// The fingerprint of the code that a background process runs. The files under it are replaced by an update, the process isn't.
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const FOLDERS = ["panel", "server"].map(name => join(import.meta.dirname, "..", name))

export function fingerprint() {
    const hash = createHash("sha256")
    for (const folder of FOLDERS)
        for (const name of readdirSync(folder).sort()) hash.update(`${name}\0`).update(readFileSync(join(folder, name)))
    return hash.digest("hex").slice(0, 16)
}
