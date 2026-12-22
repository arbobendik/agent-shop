// The socket under which the service finds a folder's background process. Its file is there only while somebody listens on it, and
// belongs to one process: whoever comes second goes.
import { linkSync, rmSync, statSync } from "node:fs"
import { connect } from "node:net"

export const answers = file =>
    new Promise(resolve => {
        const socket = connect(file, () => resolve(true))
        socket.on("error", () => resolve(false))
        socket.on("connect", () => socket.end())
    })

// Listens in a place that nobody watches and then puts the file where it is looked for. False when another process answers there.
export async function listenAs(server, file, meanwhile) {
    rmSync(meanwhile, { force: true })
    await new Promise((resolve, reject) => server.once("error", reject).listen(meanwhile, resolve))
    // A link is made only where nothing is; so of two at once one is first.
    const isFirst = () =>
        new Promise(resolve => resolve(linkSync(meanwhile, file))).then(
            () => true,
            () => false,
        )
    const inode = () => statSync(file, { throwIfNoEntry: false })?.ino
    while (!(await isFirst())) {
        const found = inode()
        if (await answers(file)) return false
        // Left behind by a process that was killed; unless another one has just put its own there.
        if (inode() === found) rmSync(file, { force: true })
    }
    rmSync(meanwhile)
    return true
}
