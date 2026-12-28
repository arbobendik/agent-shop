import { element } from "/box.js";
import { openDialog } from "/dialog.js";
import { call } from "/stream.js";
import { confirmWithList } from "/wipe.js";

export const stepsAhead = (...steps) => element("ol", { class: "steps-ahead" }, ...steps.map((step) => element("li", {}, step)));

export const STARTS = "A new session starts with exactly this text, with the same model and effort, in the same folder unless the text names another one.";
const ASKS = "Its first turn can't ask you; what needs permission is refused there. Your next message to it opens the questions.";
const starts = ({ asks }) => (asks ? `${STARTS} ${ASKS}` : STARTS);
const woken = ({ name, state }) => (state === "ended" ? [element("p", {}, `${name} has ended. It is woken up for this.`)] : []);

export function copy(session, show, manager) {
  const { id, name } = session;
  const dialog = openDialog(`Copy ${name}?`, "Copy", async () => (await call("POST", `/api/sessions/${id}/copy`, {})).error, { tone: "calm" });
  dialog.fill(
    stepsAhead(
      `${name} writes an updated version of its original goal prompt, with the goals that have shifted since.`,
      manager ? `Its manager ${manager} vets the text and adjusts it where needed.` : "It has no manager, so you check the text here.",
      starts(session),
    ),
    element("p", {}, `${name} itself goes on as before. You can call it off at its box until the new session starts.`),
    ...woken(session),
  );
}

export const swap = (session, show, manager) => confirmWithList(session, {
  title: `Swap ${session.name} for a new session?`,
  doIt: "Swap, then delete the old one",
  path: `/api/sessions/${session.id}/swap`,
  heir: true,
  isNeeded: true,
  intro: [
    stepsAhead(
      `${session.name} recites its instructions, and only those: nothing of its progress. ${manager ? `Its manager ${manager} holds it to that.` : ""}`,
      manager ? `${manager} verifies the text on its own.` : "It has no manager, so you check the text here.",
      starts(session),
      `Once ${manager ? `${manager} has` : "you have"} confirmed that the new session works, ${session.name} is deleted for good, as listed below. Until then you can call it off at its box, and nothing is deleted.`,
    ),
    ...woken(session),
  ],
});
