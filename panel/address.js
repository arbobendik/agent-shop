// The socket under which the service finds a folder's background process. Its file is there only while somebody listens on it, and
// belongs to one process: whoever comes second goes.
import { linkSync, rmSync, statSync } from "node:fs"
import { connect, createServer } from "node:net"
import { talk } from "./lines.js"

export const answers = file =>
    new Promise(resolve => {
        const socket = connect(file, () => resolve(true))
        socket.on("error", () => resolve(false))
        socket.on("connect", () => socket.destroy())
    })

// The process's end: whoever connects is greeted, and all who are connected hear everything. The next service may be there
// before the last one's socket closes, and one who only looks whether somebody answers takes the word from nobody.
export function createCalls({ hello, onMessage, onError }) {
    const connected = new Set()
    const server = createServer(socket => {
        const tell = talk(socket, onMessage)
        connected.add(tell)
        socket.on("error", onError)
        socket.on("close", () => connected.delete(tell))
        tell(hello())
    })
    return { server, tellAll: message => connected.forEach(tell => tell(message)) }
}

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
