// The lines of a stream that isn't trusted. One that never ends would fill the memory and take the whole service down.
export async function* linesOf(stream, longest) {
    let parts = [], size = 0
    for await (const chunk of stream.setEncoding("utf8")) {
        const [end, ...lines] = chunk.split("\n")
        parts.push(end)
        size += end.length
        if (size > longest) throw new Error("a line of it is too long")
        for (const line of lines) {
            yield parts.join("")
            parts = [line]
            size = line.length
        }
    }
}
