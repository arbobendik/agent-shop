// A file that an agent or its manager was asked for. When its turn is over without one, he is asked what to do, with its last
// words. The file can still come meanwhile; then the question closes by itself.
import { askAsHim, mustBeThere, send } from "./job-steps.js"
import { saveJob } from "./jobs.js"
import { aside } from "./line.js"
import { Refusal } from "./requests.js"
import { sessionOfId } from "./sessions.js"
import { waitForFile } from "./waiting.js"
import { lastWords } from "./was-given.js"

const LONGEST_ANSWER = 4000

// Only where its process ends with the turn it can be asked with an input of his own.
const canAskAsHim = id => {
    const { state, canKeep } = sessionOfId(id) ?? {}
    return state === "ended" || canKeep === true
}

// asked: {who: {id, name}, role: "agent" or "manager", what: "text", "approval" or "confirmation", isIt(name): whether a file is it,
// others: sessions that must be through, too, write(): makes the message once more, accept(text): the result of what he writes
// himself, or a Refusal, draft, before(): what is done directly before he is asked}. Answers {path, text} of the file or {his: result}.
export async function waitOrAsk(job, asked) {
    const { who, isIt, others = [], write } = asked
    if (job.needs) await saveJob(job, { needs: null, missing: undefined, text: job.words })
    for (;;) {
        if (job.asMe) await askAsHim(job, who.id, write)
        const found = await waitForFile(job, isIt, { writers: [who, ...others] })
        if (found.path) return found
        const answer = await askHim(job, asked, found.missing)
        if (answer.path) return answer
        if (answer.choice === "write") return { his: answer.value }
        if (answer.choice === "as-me") await saveJob(job, { asMe: true, text: `${who.name} is asked as you when its turn ends` })
        if (answer.choice !== "again") continue
        await saveJob(job, { sent: false, sending: false })
        await send(job, who.id, write)
    }
}

async function askHim(job, { who, role, what, isIt, accept, draft = "", before = () => {} }, text) {
    mustBeThere(who.id, who.name)
    await before()
    const answer = (await lastWords(who.id, job.message?.at ?? 0))?.slice(0, LONGEST_ANSWER) ?? null
    await saveJob(job, { needs: "missing", text, missing: { session: who.id, name: who.name, role, what, answer, asMe: canAskAsHim(who.id), waits: sessionOfId(who.id)?.state === "waiting", draft } })
    const check = async ({ choice, text }) => {
        if (choice === "as-me" && !canAskAsHim(who.id)) throw new Refusal(400, `${who.name} is held open by another program, so its process doesn't end with its turn.`)
        return { choice, value: choice === "write" ? await accept(text) : null }
    }
    return aside(job, async () => {
        const result = await waitForFile(job, isIt, { needs: "missing", check })
        await saveJob(job, { needs: null, missing: undefined, text: job.words })
        return result
    })
}
