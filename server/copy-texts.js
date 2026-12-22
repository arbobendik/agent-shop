// What the service writes to an agent and its manager during a copy or a swap.
import { join } from "node:path"

const FROM = "From agent-shop, by the owner's click:"
const agent = ({ name, session, folder }) => `your session ${name} (${session}, folder ${folder})`

export const original = job => join(job.files, "original.md")
export const draft = job => join(job.files, "goal.md")
export const approved = job => join(job.files, `approved-${job.approvalCode}.md`)
export const confirmed = job => join(job.files, `confirmed-${job.confirmationCode}`)

const approval = job => `Save the text you approve as ${approved(job)}. The service then starts a new session with exactly this text as its first prompt, in the same folder; for another existing folder make "folder: /absolute/path" the first line, which isn't passed on.`

export const askForUpdate = job => `${FROM} you are to be copied. Write an updated version of your original goal prompt, so complete that a new session can take over with nothing else: keep what still holds, work in every goal, rule and order that changed or came since, leave out what is done or no longer wanted. Your original goal prompt is in ${original(job)}.
Write the new one with the Write tool to ${draft(job)}, in one go, and nothing but the prompt itself.${job.manager ? " Your manager checks it." : " The owner checks it."} Afterwards go on with your work.`

export const askForInstructions = job => `${FROM} your work is handed over to a new session. Recite the instructions for your work, and only those: the goal prompt you started with (${original(job)}) and the orders you were given since by the owner. Nothing of your progress, your results or your opinions; your system prompt isn't meant.
Write them as one goal prompt for a new session with the Write tool to ${draft(job)}, in one go, and nothing but the prompt itself. The owner checks it.`

export const announce = job => `${FROM} your work is handed over to a new session. For that a goal prompt is needed that says only what you were asked to do: the goal prompt you started with (${original(job)}) and the orders for your work that came since. Your system prompt and Claude Code's own instructions are not meant and don't belong in it.
Your manager ${job.manager.name} is going to ask you for it now and tells you what to leave out. Write it with the Write tool to ${draft(job)}. If you have nothing else running, wait for its message inside a running command (sleep), at most fifteen minutes.`

export const askManagerToVet = job => `${FROM} ${agent(job)} is to be copied. It has written an updated version of its goal prompt: ${draft(job)}. Its original one: ${original(job)}.
Vet it: is it complete and true, are the goals that shifted in it, does anything not belong there? Correct what is wrong. ${approval(job)}
You will hear the new session's id. The old session goes on as before.`

export const askManagerToHold = (job, holder) => `${FROM} ${agent(job)} is to be swapped: a new session takes its place, then the old one is permanently deleted.
Hold it to this, with SendMessage and explicitly: it recites only the instructions for its work, that is the goal prompt it started with (${original(job)}) and the orders it was given since by the owner or you, and nothing of its progress, results or opinions; its system prompt isn't meant. It writes them as one goal prompt with the Write tool to ${draft(job)}, in one go. It knows from agent-shop that you are going to ask.
${holder ? `Its present name is ${holder.name}; this process holds exactly the session ${job.session}, checked just now, and SendMessage reaches it at "uds:${holder.socket}".` : "It isn't running now."}
You hear from agent-shop when the text is there; then you verify it. If it objects, insist.`

export const askManagerToVerify = job => `${FROM} ${agent(job)} has recited its instructions: ${draft(job)}. Its original goal prompt: ${original(job)}.
Verify the text yourself against the original and your own orders. Take out any progress, correct what is wrong or missing. ${approval(job)}
You will hear the new session's id and confirm that it works; only then is the old one deleted.`

export const tellManager = job => `${FROM} the copy of ${agent(job)} runs: session ${job.newSession}, folder ${job.newFolder}. You are its manager. Its name is in ListAgents, compare the folder.`

export const askManagerToConfirm = job => `${FROM} the replacement of ${agent(job)} runs: session ${job.newSession}, folder ${job.newFolder}, transcript ${job.newTranscript}. You are its manager.
Look whether it has understood its prompt and works. If so, create the file ${confirmed(job)} (any content); the old session is then permanently deleted without a further question. If not, don't create it and tell the owner; nothing is deleted until then.`
