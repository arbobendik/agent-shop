import { element } from "/box.js";
import { openDialog, waysToGoOn } from "/dialog.js";
import { goalFields } from "/goal.js";
import { askWhatNow } from "/missing.js";
import { newChatButton } from "/new-chat.js";
import { call } from "/stream.js";
import { confirmWithList, whatGoes, wipe } from "/wipe.js";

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
  dialog.fill(element("p", {}, `${reason(session, job)} ${session.name} is then deleted for good, as listed here.`), newChatButton(job, dialog.close), ...whatGoes(job));
}

const showNewList = (session, job) => confirmWithList(session, {
  title: `More to delete of ${session.name}`, doIt: "Delete for good", path: `/api/jobs/${job.id}/list`, job, heir: job.kind !== "wipe", firstChoice: job.takesAgent,
  intro: [element("p", {}, "Something has come into the list since you saw it.")],
});

function askAfterRestart(session, job) {
  const ways = {
    send: { label: "It didn't arrive", doIt: "Send it again", tone: "calm" },
    arrived: { label: "It arrived, I have looked", doIt: "Go on", tone: "calm" },
  };
  const { node, chosen } = waysToGoOn(ways, (way) => dialog.offer(ways[way]));
  const dialog = openDialog("Did the last message arrive?", ways.send.doIt, () => answer(job, "resend", { send: chosen() === "send" }), { tone: "calm", leave: "Later", job });
  dialog.fill(element("p", {}, "The service was restarted while it sent a message, and the transcript doesn't show it."), node);
}

const askWhatIsMissing = (session, job) => askWhatNow(session, job, (body) => answer(job, "missing", body));

// What a job asks him: the words in the box, and the button below them with the popup it opens.
const NEEDS = {
  approve: { words: () => "Its text waits for you", label: "Check it", open: checkText },
  confirm: { words: () => "The new session runs", label: "Look at it", open: confirmNew },
  list: { words: () => "There is more to delete than you saw", label: "Look at it", open: showNewList },
  missing: { words: ({ missing: { name, what } }) => (what === "confirmation" ? `${name} didn't confirm` : `No word from ${name}`), label: "What now?", open: askWhatIsMissing },
  resend: { words: () => "Did the last message arrive?", label: "What now?", open: askAfterRestart },
};

const cancel = (job) => call("POST", `/api/jobs/${job.id}/cancel`, {}).then(({ error }) => error);

// The words for the present step of a job and its buttons: {label, press}; press answers what went wrong, if anything.
export function present(session, job) {
  const question = Object.hasOwn(NEEDS, job.needs ?? "") ? NEEDS[job.needs] : null;
  const firm = job.step !== "queued" && (job.kind === "wipe" || (FIRM.includes(job.step) && !question));
  return {
    words: question?.words(job) ?? job.error ?? job.text,
    buttons: [
      // What failed is over; a new list shows what is still there.
      ...(job.step === "failed" && job.isDeletion ? [{ label: "Try again", press: () => void wipe(session) }] : []),
      ...(question ? [{ label: question.label, press: () => question.open(session, job) }] : []),
      ...(firm ? [] : [{ label: "Call off", press: () => cancel(job) }]),
    ],
  };
}
