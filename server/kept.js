// His words for a headless session, kept until its process has ended. Then the session is started again with them, so
// they are really his input. One file per session in AGENT_SHOP_HOME/kept; it goes when the text stands in the transcript.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { SHOP_HOME } from "./config.js"
import { checkedText, deliver } from "./messages.js"
import { attempt } from "./queue.js"
import { readHolders } from "./registry.js"
import { Refusal, sendJson } from "./requests.js"
import { allowed, holderOf, onChange, sessionOfId, setKept, tell } from "./sessions.js"
import { parse } from "./tail.js"
import { endOf, wasGiven } from "./was-given.js"

const KEPT = join(SHOP_HOME, "kept")
const fileOf = id => join(KEPT, `${id}.json`)
const texts = new Map() // session: {text, at, from: where the transcript ended before the text was given, or null, error}
const giving = new Set()
const reached = new Set() // sessions whose last kept text has reached them

async function save(id, kept) {
    texts.set(id, kept)
    await mkdir(KEPT, { recursive: true, mode: 0o700 })
    await writeFile(`${fileOf(id)}.new`, JSON.stringify(kept), { mode: 0o600 })
    await rename(`${fileOf(id)}.new`, fileOf(id))
    setKept(id, { text: kept.text, at: kept.at, error: kept.error ?? null })
}

async function forget(id) {
    texts.delete(id)
    await rm(fileOf(id), { force: true })
    if (sessionOfId(id)) setKept(id, null)
}

// Gives the text if nobody holds the session now. Otherwise it waits on: the next end of a process calls again.
async function give(id) {
    const kept = texts.get(id)
    if (!kept || kept.error || giving.has(id) || (await readHolders()).some(holder => holder.id === id)) return
    if (!allowed.chat) return save(id, { ...kept, error: 'Not sent: "chat" was switched off when the turn ended. It isn\'t sent by itself any more.' })
    giving.add(id)
    const failure = await (async () => {
        if (kept.from !== null && await wasGiven(id, kept.from, text => text === kept.text)) return tell({ type: "delivered", id, text: kept.text, at: Date.now() })
        await save(id, { ...kept, from: await endOf(id) })
        await deliver(id, kept.text, { onlyEnded: true, his: true, words: true, wanted: () => allowed.chat, tries: 1 })
    })().then(() => null, error => error)
    giving.delete(id)
    // Somebody else was faster: wait for the end of that process, too.
    if (failure?.status === 409 && (await readHolders()).some(holder => holder.id === id)) return
    if (!texts.has(id)) return
    if (failure) return save(id, { ...texts.get(id), error: failure.message })
    reached.add(id)
    await forget(id)
}

export async function keepText(id, given) {
    const text = checkedText(given), session = sessionOfId(id)
    if (!session) throw new Refusal(404, "This session isn't known.")
    if (session.state === "ended") throw new Refusal(409, "The session has ended already; send the message normally, it wakes it up.")
    if (!session.canKeep) throw new Refusal(409, "The session is held open by another program, so its process doesn't end with its turn.")
    if (texts.has(id)) throw new Refusal(409, "A message is waiting for the end of this session's turn already.")
    if (session.job && session.job.step !== "failed") throw new Refusal(409, `A ${session.job.kind} of this session is running.`)
    reached.delete(id)
    await save(id, { text, at: Date.now(), from: null })
    if (!holderOf(id)) give(id)
}

export async function takeBack(request, response, [, id]) {
    if (!texts.has(id) && reached.has(id)) return sendJson(response, 200, { delivered: true })
    if (!texts.has(id)) throw new Refusal(404, "No message is waiting for this session.")
    if (giving.has(id)) throw new Refusal(409, "The message is being given to the session right now.")
    const { text } = texts.get(id)
    await forget(id)
    sendJson(response, 200, { text })
}

export async function resumeKept() {
    await mkdir(KEPT, { recursive: true, mode: 0o700 })
    for (const name of (await readdir(KEPT)).filter(name => name.endsWith(".json"))) await attempt(name, async () => {
        const id = name.slice(0, -".json".length)
        if (!sessionOfId(id)) return rm(join(KEPT, name))
        await save(id, await parse(await readFile(join(KEPT, name), "utf8")))
        give(id)
    })
    onChange(({ type, session, id }) => {
        if (type === "session" && session.state === "ended" && texts.has(session.id)) attempt(`Kept message for ${session.name}`, () => give(session.id))
        if (type === "gone" && texts.has(id)) forget(id)
    })
}
