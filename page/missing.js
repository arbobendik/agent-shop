import { element } from "/box.js";
import { openDialog } from "/dialog.js";
import { goalFields } from "/goal.js";

// An agent or a manager was asked for a text, or whether the new session works, and ended its turn without it. He sees what
// it said last and decides how it goes on; `send(body)` answers what went wrong, if anything.
export function askWhatNow(session, job, send) {
  const { name, what, answer, asMe, draft } = job.missing;
  const confirms = what === "confirmation";
  const goal = confirms ? null : goalFields(session, { id: job.id, draft });
  const ways = {
    again: { label: `Ask ${name} again`, doIt: "Ask again", tone: "calm" },
    ...(asMe && { "as-me": { label: `Ask ${name} as me when its turn ends: then it is your own input, no message from agent-shop`, doIt: "Ask as me", tone: "calm" } }),
    write: confirms
      ? { label: `I have looked myself: the new session works, and ${session.name} can go`, doIt: `Delete ${session.name}`, tone: "dangerous" }
      : { label: "I write it myself; nobody checks it after me", doIt: "Start the new session with this text", tone: "calm" },
  };
  let way = "again";
  const fields = element("div", { class: "goal", hidden: "" }, ...(goal?.fields ?? []));
  const choices = Object.entries(ways).map(([key, { label }]) => {
    const input = element("input", { type: "radio", name: "way", ...(key === way && { checked: "" }) });
    input.addEventListener("change", () => {
      way = key;
      fields.hidden = !goal || way !== "write";
      dialog.offer(ways[way]);
    });
    return element("label", { class: "choice" }, input, element("span", {}, label));
  });
  const dialog = openDialog(`${name} didn't write ${confirms ? "whether the new session works" : "the text"}`, ways.again.doIt,
    () => send({ choice: way, ...(way === "write" && goal && { text: goal.text() }) }), { tone: "calm", leave: "Later", job });
  dialog.fill(
    element("p", {}, `${job.text}.`),
    ...(answer ? [element("section", {}, element("h3", {}, "It said last"), element("blockquote", {}, answer))] : []),
    element("div", { class: "ways", role: "radiogroup", "aria-label": "What now?" }, ...choices),
    fields,
  );
}
