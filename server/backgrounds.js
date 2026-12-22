// What the agents show in their boxes: their own content, so it is served without any rights, from the other port.
import { constants, open } from "node:fs/promises"
import { join } from "node:path"
import { PORT, SHOP_HOME } from "./config.js"
import { keepGround } from "./ground.js"
import { harmIn } from "./harmless.js"
import { COMMON_HEADERS, Refusal } from "./requests.js"

export const BACKGROUNDS = join(SHOP_HOME, "backgrounds")
const LARGEST_BACKGROUND = 256 << 10
// No scripts, no network, no links: only what stands in the file itself.
const BACKGROUND_HEADERS = {
    ...COMMON_HEADERS, "content-type": "text/html; charset=utf-8", "x-dns-prefetch-control": "off",
    "content-security-policy": `sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; `
        + `base-uri 'none'; form-action 'none'; frame-ancestors http://127.0.0.1:${PORT}`,
}

// Browsers connect to the address of a frame or of rel=preconnect before the content rules refuse to load anything.
const problemOf = page => {
    const reason = /<(?:link|i?frame)/i.test(page) ? "It has a <link> or a frame, which isn't allowed." : harmIn(page)
    return reason && `Its background isn't shown. ${reason}`
}

// {at, page} or {at, problem}, or null when there is none. An agent can put anything there: only a real file, no link, no pipe,
// and its size is known before it is read.
export async function backgroundOf(id) {
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(join(BACKGROUNDS, `${id}.html`), flags).then(opened => opened, () => null)
    if (!handle) return null
    const stat = await handle.stat(), fits = stat.isFile() && stat.size <= LARGEST_BACKGROUND, at = Math.round(stat.mtimeMs)
    const read = fits ? await handle.read(Buffer.alloc(stat.size), 0, stat.size, 0).then(result => result, () => null) : null
    await handle.close()
    if (!read) return { at, problem: "Its background isn't a file of at most 256 KB." }
    const page = read.buffer.toString("utf8", 0, read.bytesRead), problem = problemOf(page)
    return problem ? { at, problem } : { at, page }
}

export async function sendBackground(request, response, [, id]) {
    const { page, problem } = await backgroundOf(id) ?? { problem: "This session has no background." }
    if (problem) throw new Refusal(404, problem)
    response.writeHead(200, BACKGROUND_HEADERS)
    response.end(keepGround(page))
}
