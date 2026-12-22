import { element } from "/box.js";
import { openDialog } from "/dialog.js";
import { goalFields } from "/goal.js";
import { askWhatNow } from "/missing.js";
import { call } from "/stream.js";
import { confirmWithList } from "/wipe.js";

// These can't be called off any more, unless something is asked first.
const FIRM = ["deleting", "failed"];
// With a manager he is asked these only if the service can't see that the manager decided itself; its text says so.
const FOR_MANAGERS = ["approve", "confirm"];
const reason = (session, { needs, text }) => (session.manager && FOR_MANAGERS.includes(needs) ? `${text}.` : "");

const answer = async (job, needs, body) => (await call("POST", `/api/jobs/${job.id}/${needs}`, body)).error;

function checkText(session, job) {
  const goal = goalFields(session, job);
  const dialog = openDialog(`The goal prompt from ${session.name}`, "Approve and start the new session", () => answer(job, "approve", { text: goal.text() }), { tone: "calm", leave: "Later", job });
  dialog.fill(element("p", {}, `${reason(session, job)} The new session starts with exactly this text. Change what you like.`), ...goal.fields);
}

function confirmNew(session, job) {
  const dialog = openDialog("Does the new session work?", `It works, delete ${session.name}`, () => answer(job, "confirm", {}), { leave: "Later", job });
  dialog.fill(element("p", {}, `${reason(session, job)} ${session.name} is then deleted for good, as you saw it in the list.`));
}

const showNewList = (session, job) => confirmWithList(session, {
  title: `More to delete of ${session.name}`, doIt: "Delete for good", path: `/api/jobs/${job.id}/list`, job, heir: true,
  intro: [element("p", {}, "Something has come into the list since you saw it.")],
});

function openChat(session, job) {
  document.dispatchEvent(new CustomEvent("open-session", { detail: job.newSession }));
}

// What a job asks him: the words in the box and the buttons below them.
const NEEDS = {
  missing: { words: ({ missing }) => `${missing.name} didn't write ${missing.what === "confirmation" ? "whether the new session works" : "the text"}`, choices: { "What now?": (session, job) => askWhatNow(session, job, (body) => answer(job, "missing", body)) } },
  approve: { words: () => "Its text waits for you", choices: { "Check the text": checkText } },
  confirm: { words: () => "The new session runs", choices: { "Look at it": openChat, "It works": confirmNew } },
  list: { words: () => "There is more to delete than you saw", choices: { "Look at the list": showNewList } },
  resend: {
    words: () => "The service was restarted; perhaps the last message didn't arrive",
    choices: { "Send it again": (session, job) => answer(job, "resend", { send: true }), "It arrived": (session, job) => answer(job, "resend", { send: false }) },
  },
};

const cancel = (session, job) => call("POST", `/api/jobs/${job.id}/cancel`, {}).then(({ error }) => error);

// The words for the present step of a job and its buttons: {label, press}; press answers what went wrong, if anything.
export function present(session, job) {
  const { words, choices = {} } = NEEDS[job.needs] ?? {};
  const all = job.kind === "wipe" || (FIRM.includes(job.step) && !job.needs) ? choices : { ...choices, "Call it off": cancel };
  return { words: words?.(job) ?? job.error ?? job.text, buttons: Object.entries(all).map(([label, run]) => ({ label, press: () => run(session, job) })) };
}
