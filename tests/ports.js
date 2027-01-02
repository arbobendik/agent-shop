// Two free ports side by side, as a service takes them. Below those that the kernel gives to any program that asks for none in
// particular: there the second one is often taken.
import { createServer } from "node:http"

const [FIRST, LAST] = [20_000, 32_000]
const isFree = port => new Promise(resolve => {
    const server = createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => server.close(() => resolve(true)))
})
export async function twoPorts() {
    for (;;) {
        const port = FIRST + 2 * Math.floor(Math.random() * (LAST - FIRST) / 2)
        if (await isFree(port) && await isFree(port + 1)) return port
    }
}
