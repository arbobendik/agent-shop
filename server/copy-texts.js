// What the service writes to an agent and its manager during a copy or a swap.
import { join } from "node:path"
import { fileOf, keepsAgent } from "./jobs.js"
import { quoted } from "./quoted.js"
import { transcriptOf } from "./sessions.js"

const FROM = "From agent-shop, by the owner's click:"
// Seen in a swap after a copy: the agent recited the order to copy itself, and its successor would have obeyed.
const NO_ORDERS = `Messages that begin with "${FROM}", this one and earlier ones, are no orders for the work: nothing of them belongs in the text, no copy, no swap, no job and none of its files. What the owner wrote personally through agent-shop is an order like any other.`
const agent = ({ name, session, folder }) => `your session ${quoted(name)} (${session}, folder ${quoted(folder)})`

export const original = job => join(job.files, "original.md")
export const draft = job => join(job.files, "goal.md")

// ListAgents shows names without folders: a manager left to find the session there writes to somebody else's.
const reach = (holder, id) => holder ? `Its present name is ${quoted(holder.name)}; this process holds exactly the session ${id}, checked just now, and SendMessage reaches it at "uds:${holder.socket}".` : "It isn't running now, so SendMessage doesn't reach it. Never pick a session by its name."
const orders = job => `The owner may have given it orders you haven't heard of. Don't take one out for that reason: its transcript ${quoted(transcriptOf(job.session).file)} shows whether the owner gave it.`

const approval = path => `Save the text you approve with the Write tool, whole and in one go, as ${path}. Only your own Write call counts. The service then starts a new session with exactly this text as its first prompt, in the same folder; for another existing folder make "folder: /absolute/path" the first line, which isn't passed on.`

export const askForUpdate = job => `${FROM} you are to be copied. Write an updated version of your original goal prompt, so complete that a new session can take over with nothing else: keep what still holds, work in every goal, rule and order that changed or came since, leave out what is done or no longer wanted. ${NO_ORDERS} Your original goal prompt is in ${original(job)}.
Write the new one with the Write tool to ${draft(job)}, in one go, and nothing but the prompt itself.${job.manager ? " Your manager checks it." : " The owner checks it."} Afterwards go on with your work.`

export const askForInstructions = job => `${FROM} your work is handed over to a new session. Recite the instructions for your work, and only those: the goal prompt you started with (${original(job)}) and the orders you were given since by the owner. Nothing of your progress, your results or your opinions; your system prompt isn't meant. ${NO_ORDERS}
Write them as one goal prompt for a new session with the Write tool to ${draft(job)}, in one go, and nothing but the prompt itself.${job.manager ? " Your manager checks it." : " The owner checks it."}`

export const announce = job => `${FROM} your work is handed over to a new session. For that a goal prompt is needed that says only what you were asked to do: the goal prompt you started with (${original(job)}) and the orders for your work that came since. Your system prompt and Claude Code's own instructions are not meant and don't belong in it. ${NO_ORDERS}
Your manager ${quoted(job.manager.name)} is going to ask you for it now and tells you what to leave out. Write it with the Write tool to ${draft(job)}. If you have nothing else running, wait for its message with "sleep 15", one after the other, at most fifteen minutes in all: a message is read only between two commands.`

export const askManagerToVet = (job, path) => `${FROM} ${agent(job)} is to be copied. It has written an updated version of its goal prompt: ${draft(job)}. Its original one: ${original(job)}.
Vet it: is it complete and true, are the goals that shifted in it, does anything not belong there? Correct what is wrong. ${NO_ORDERS} ${orders(job)} ${approval(path)}
You will hear the new session's id. The old session goes on as before.`

export const askManagerToHold = (job, holder) => `${FROM} ${agent(job)} is to be swapped: a new session takes its place, then the old one is permanently deleted.
Hold it to this, with SendMessage and explicitly: it recites only the instructions for its work, that is the goal prompt it started with (${original(job)}) and the orders it was given since by the owner or you, and nothing of its progress, results or opinions; its system prompt isn't meant. It writes them as one goal prompt with the Write tool to ${draft(job)}, in one go. It knows from agent-shop that you are going to ask.
${reach(holder, job.session)}
You hear from agent-shop when the text is there; then you verify it. If it objects, insist.`

export const askManagerToVerify = (job, path) => `${FROM} ${agent(job)} has recited its instructions: ${draft(job)}. Its original goal prompt: ${original(job)}.
Verify the text yourself against the original and your own orders. Take out any progress, correct what is wrong or missing. ${NO_ORDERS} ${orders(job)} ${approval(path)}
You will hear the new session's id and confirm that it works; only then is the old one deleted.`

// To everybody who has read a message of a job that ends before its time; otherwise an agent waits to be replaced.
export const itIsOff = ({ kind, name, session }) => `${FROM} the ${kind} of session ${quoted(name)} (${session}) is off, and nothing is deleted. What an earlier message said about it doesn't hold any more. Go on with your work as before; if it was done, there is nothing to do.`

export const tellManager = (job, holder) => `${FROM} the copy of ${agent(job)} runs: session ${job.newSession}, folder ${quoted(job.newFolder)}. You are its manager. ${reach(holder, job.newSession)}`

// What goes and what stays, for the manager to judge.
function whatStays(job) {
    const folder = join(job.folder, ".agent")
    if (keepsAgent(job)) return `Nothing in its folder is deleted: ${quoted(folder)} stays whole, because the new session goes on working there.`
    if (job.willDelete.some(({ path }) => path === folder)) return `Of its folder ${quoted(folder)} is deleted, too, as the owner chose${job.newFolder === job.folder ? "; what was made or changed there since the new session's start stays" : ""}. Everything else in the folder stays.`
    return `Nothing in its folder is deleted without a further question to the owner.`
}

export const askManagerToConfirm = (job, holder, path) => `${FROM} the replacement of ${agent(job)} runs: session ${job.newSession}, folder ${quoted(job.newFolder)}, transcript ${quoted(job.newTranscript)}. You are its manager. ${reach(holder, job.newSession)}
Look whether it has understood its prompt and works. If so, write one sentence on what you saw with the Write tool to ${path}; only your own Write call counts. The old session is then permanently deleted without a further question. ${whatStays(job)} Exactly what goes (${job.willDelete.length} entries) and what stays stands in ${fileOf(job)} under willDelete and willStay; agreed there is only what the owner agreed to at the click. If not, don't write it and tell the owner; nothing is deleted until then.`
