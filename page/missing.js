import { element } from "/box.js";
import { openDialog, waysToGoOn } from "/dialog.js";
import { goalFields } from "/goal.js";
import { newChatButton } from "/new-chat.js";

export const leftToHeir = ({ folder }, { keepsAgent }) => (keepsAgent ? ` ${folder}/.agent stays: the new session goes on working there.` : "");

// An agent or a manager was asked for a text, or whether the new session works, and ended its turn without it. He sees what
// it said last and decides how it goes on; `send(body)` answers what went wrong, if anything.
export function askWhatNow(session, job, send) {
  const { name, what, answer, asMe, draft } = job.missing;
  const confirms = what === "confirmation";
  const goal = confirms ? null : goalFields(session, { id: job.id, draft });
  // The first is chosen at the start.
  const ways = {
    ...(asMe && { "as-me": { label: `Ask ${name} as me when its turn ends (recommended: your own input, not a message from agent-shop)`, doIt: "Ask as me", tone: "calm" } }),
    again: { label: `Ask ${name} again`, doIt: "Ask again", tone: "calm" },
    write: confirms
      ? { label: `I have looked myself: the new session works, and ${session.name} can go`, doIt: `Delete ${session.name}`, tone: "dangerous" }
      : { label: "I write it myself; nobody checks it after me", doIt: "Start the new session with this text", tone: "calm" },
  };
  const fields = element("div", { class: "goal", hidden: "" }, ...(goal?.fields ?? []));
  const { node, chosen } = waysToGoOn(ways, (way) => {
    fields.hidden = !goal || way !== "write";
    dialog.offer(ways[way]);
  });
  const dialog = openDialog(`${name} didn't ${confirms ? "confirm the new session" : "write the text"}`, Object.values(ways)[0].doIt,
    () => send({ choice: chosen(), ...(chosen() === "write" && goal && { text: goal.text() }) }), { tone: "calm", leave: "Later", job });
  dialog.fill(
    element("p", {}, confirms && answer ? "So nothing is deleted. Perhaps it had a reason:" : `${job.text}.`),
    ...(answer ? [element("section", {}, element("h3", {}, "It said last"), element("blockquote", {}, answer))] : []),
    ...(confirms ? [...(job.keepsAgent ? [element("p", {}, leftToHeir(session, job))] : []), newChatButton(job, dialog.close)] : []),
    node,
    fields,
  );
}
