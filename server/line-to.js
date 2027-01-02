import { Duplex } from "node:stream"

// The program's two ends as one stream. It never says that reading is over, only that all is closed: Node shuts a connection down when it
// reads the end, and whatever is written in that moment, a PING or a request, would end this service with a failed assertion.
export function lineTo({ stdin, stdout }) {
    const line = new Duplex({
        read: () => stdout.resume(),
        write: (chunk, _, done) => stdin.write(chunk, done),
        destroy(error, done) {
            stdin.destroy()
            stdout.destroy()
            done(error)
        },
    })
    stdout.on("data", chunk => line.push(chunk) || stdout.pause())
    stdout.on("close", () => line.destroy())
    // Said by the connection.
    stdin.on("error", () => line.destroy())
    return line
}
