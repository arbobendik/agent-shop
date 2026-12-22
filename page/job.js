import { element } from "/box.js";
import { openDialog } from "/dialog.js";
import { call } from "/stream.js";
import { confirmWithList } from "/wipe.js";

const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i;
// In these steps nothing waits that he could call off, unless it asks him something.
const FIRM = ["new", "preparing", "deleting", "failed"];
// With a manager he is asked these only if the service can't see that the manager decided itself; its text says so.
const FOR_MANAGERS = ["approve", "confirm"];
const reason = (session, { needs, text }) => (session.manager && FOR_MANAGERS.includes(needs) ? `${text}.` : "");

// What he changed in a text and hasn't approved yet, by job.
const edited = new Map();

const answer = async (job, needs, body) => (await call("POST", `/api/jobs/${job.id}/${needs}`, body)).error;

// The folder of the new session stands in the first line of the text, but isn't part of it.
function checkText(session, job) {
  const [line, folder = session.folder] = job.draft.match(FOLDER_LINE) ?? [""];
  const start = edited.get(job.id) ?? { folder, text: job.draft.slice(line.length) };
  const place = element("input", { class: "squircle", value: start.folder, spellcheck: "false" });
  const text = element("textarea", { class: "squircle", rows: "18" });
  text.value = start.text;
  for (const field of [place, text]) field.addEventListener("input", () => edited.set(job.id, { folder: place.value, text: text.value }));
  const dialog = openDialog(`The goal prompt from ${session.name}`, "Approve and start the new session",
    () => answer(job, "approve", { text: text.value.trim() && `folder: ${place.value}\n${text.value}` }), { tone: "calm", leave: "Later" });
  dialog.fill(
    element("p", {}, `${reason(session, job)} The new session starts with exactly this text. Change what you like.`),
    element("label", {}, "Its folder", place),
    element("label", {}, "The text", text),
  );
}

function confirmNew(session, job) {
  const dialog = openDialog("Does the new session work?", `It works, delete ${session.name}`, () => answer(job, "confirm", {}), { leave: "Later" });
  dialog.fill(element("p", {}, `${reason(session, job)} ${session.name} is then deleted for good, as you saw it in the list.`));
}

const showNewList = (session, job) => confirmWithList(session, {
  title: `More to delete of ${session.name}`, doIt: "Delete for good", path: `/api/jobs/${job.id}/list`, first: job.list, heir: true,
  intro: [element("p", {}, "Something has come into the list since you saw it.")],
});

function openChat(session, job) {
  document.dispatchEvent(new CustomEvent("open-session", { detail: job.newSession }));
}

// What a job asks him: the words in the box and the buttons below them.
const NEEDS = {
  approve: { words: "Its text waits for you", choices: { "Check the text": checkText } },
  confirm: { words: "The new session runs", choices: { "Look at it": openChat, "It works": confirmNew } },
  list: { words: "There is more to delete than you saw", choices: { "Look at the list": showNewList } },
  resend: {
    words: "The service was restarted; perhaps the last message didn't arrive",
    choices: { "Send it again": (session, job) => answer(job, "resend", { send: true }), "It arrived": (session, job) => answer(job, "resend", { send: false }) },
  },
};

const cancel = (session, job) => call("POST", `/api/jobs/${job.id}/cancel`, {}).then(({ error }) => error);

// The words for the present step of a job and its buttons: {label, press}; press answers what went wrong, if anything.
export function present(session, job) {
  const { words, choices = {} } = NEEDS[job.needs] ?? {};
  const all = job.kind === "wipe" || (FIRM.includes(job.step) && !job.needs) ? choices : { ...choices, "Call it off": cancel };
  return { words: words ?? job.error ?? job.text, buttons: Object.entries(all).map(([label, run]) => ({ label, press: () => run(session, job) })) };
}
