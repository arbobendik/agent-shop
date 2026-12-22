const END = 10

// One JSON object per line over a socket, both ways. Answers the function that sends one. A line can have many megabytes:
// takeWhole gets each as it came, before it is read, and answers whether that was enough.
export function talk(socket, onMessage, takeWhole = () => false) {
    let rest = []
    const take = line => takeWhole(line) || onMessage(JSON.parse(line))
    socket.on("data", chunk => {
        let from = 0
        for (let end = chunk.indexOf(END); end >= 0; end = chunk.indexOf(END, from)) {
            const line = Buffer.concat([...rest, chunk.subarray(from, end)])
            rest = []
            from = end + 1
            // Each by itself, so that one that fails doesn't take the next ones with it.
            queueMicrotask(() => take(line))
        }
        if (from < chunk.length) rest.push(chunk.subarray(from))
    })
    return message => socket.write(JSON.stringify(message) + "\n")
}
