// One JSON object per line over a socket, both ways. Answers the function that sends one.
export function talk(socket, onMessage) {
    let rest = ""
    socket.setEncoding("utf8")
    socket.on("data", text => {
        rest += text
        if (!text.includes("\n")) return
        const lines = rest.split("\n")
        rest = lines.pop()
        // Each by itself, so that one that fails doesn't take the next ones with it.
        for (const line of lines) queueMicrotask(() => onMessage(JSON.parse(line)))
    })
    return message => socket.write(JSON.stringify(message) + "\n")
}
