// Stands in for the program that connects to another machine: HTTP/2 over standard input and output, and behind it test services of this
// one as the containers. node connect.js FILE; FILE, read again whenever it changes: {"containers": {"a1": {"port": 4760, "starters": {}}}}.
// "wrong" beside the containers: entries that are added to the list as they are. It writes its process number to FILE.pid. A container's
// frames are at its port + 1, as everywhere. "given": [[FROM, TO]] beside a port: in the lists of records there FROM is given as TO,
// because on two real machines the configuration has the same path.
import { readFileSync, watch, writeFileSync } from "node:fs"
import { request } from "node:http"
import { createServer } from "node:http2"
import { basename, dirname } from "node:path"
import { Duplex } from "node:stream"
import { text } from "node:stream/consumers"

const FILE = process.argv[2]
const FRAMES = "9001"
const OWN = ["connection", "keep-alive", "transfer-encoding", "host", "x-container", "x-port"]
const all = () => JSON.parse(readFileSync(FILE, "utf8"))
const read = () => all().containers
const lists = new Set()
const list = () => `${JSON.stringify({ containers: [...Object.entries(read()).map(([name, { session, starters = {} }]) => ({ name, session, starters })), ...all().wrong ?? []] })}\n`
const rest = headers => Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(":") && !OWN.includes(name)))

const server = createServer({ maxSessionMemory: 256 })
server.on("stream", (stream, headers) => {
    const name = headers["x-container"], container = read()[name]
    const refuse = (status, error) => stream.destroyed || stream.headersSent ? stream.close() : stream.respond({ ":status": status, "x-relay": "1", "content-type": "application/json" }) ?? stream.end(JSON.stringify({ error }))
    stream.on("error", () => {})
    if (name === undefined && headers[":path"] === "/containers") {
        stream.respond({ ":status": 200, "content-type": "application/x-ndjson" })
        stream.write(list())
        lists.add(stream)
        return stream.on("close", () => lists.delete(stream))
    }
    if (!container) return refuse(404, `There is no container ${name}.`)
    const port = container.port + (headers["x-port"] === FRAMES ? 1 : 0)
    const inside = request({ host: "127.0.0.1", port, method: headers[":method"], path: headers[":path"], headers: { ...rest(headers), host: `127.0.0.1:${port}` } }, answer => {
        const isList = container.given && headers[":path"].endsWith("/leave"), { "content-length": length, ...others } = rest(answer.headers)
        stream.respond({ ...others, ...!isList && length && { "content-length": length }, ":status": answer.statusCode })
        if (isList) return void text(answer).then(list => stream.end(container.given.reduce((list, pair) => list.replaceAll(...pair), list)))
        answer.pipe(stream)
        answer.on("close", () => answer.complete || stream.close())
    })
    inside.on("error", () => refuse(502, `The agent-shop of ${name} doesn't answer.`))
    stream.on("close", () => inside.destroy())
    stream.pipe(inside)
})
server.emit("connection", Duplex.from({ readable: process.stdin, writable: process.stdout }))
watch(dirname(FILE), (_, name) => name === basename(FILE) && lists.forEach(stream => stream.write(list())))
process.stdin.on("close", () => process.exit())
writeFileSync(`${FILE}.pid`, String(process.pid))
console.error("connected")
