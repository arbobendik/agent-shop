import { element } from "/box.js";
import { openDialog, sizeOf, waysToGoOn } from "/dialog.js";
import { goalFields } from "/goal.js";
import { bringBack } from "/lost.js";
import { askWhatNow } from "/missing.js";
import { codeList } from "/move.js";
import { newChatButton } from "/new-chat.js";
import { call } from "/stream.js";
import { confirmWithList, placed, whatGoes, wipe } from "/wipe.js";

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
  const dialog = openDialog(`Does the new session${session.machine ? ` on ${session.machine}` : ""} work?`, `It works, delete ${session.name}`, () => answer(job, "confirm", {}), { leave: "Later", job });
  dialog.fill(element("p", {}, `${reason(session, job)} ${session.name} is then deleted for good, as listed here.`), newChatButton(job, dialog.close), ...whatGoes(job, session));
}

const showNewList = (session, job) => confirmWithList(session, {
  title: `More to delete of ${placed(session)}`, doIt: "Delete for good", path: `/api/jobs/${job.id}/list`, job, heir: job.kind !== "wipe", firstChoice: job.takesAgent,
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

function askAboutProcesses(session, job) {
  const dialog = openDialog(`These would end with ${session.name}`, "End them and move it", () => answer(job, "processes", { seen: job.processes }), { leave: "Later", job });
  dialog.fill(element("p", {}, "They have come since you saw the list. A process can't be moved."), codeList(job.processes));
}

function askToLookAgain(session, job) {
  const dialog = openDialog(`${session.name} isn't through yet`, "Try again", () => answer(job, "again", {}), { tone: "calm", leave: "Later", job });
  dialog.fill(element("p", {}, job.text), element("p", {}, "The other side has all of it, so it can't go back by itself. Nothing is lost, and it never runs on both."));
}

const REMOVED = "removed there";
// What each is now: {path, aside: where the new one lies, null when it was removed there, target: where it leads when it is a link}. The names
// come from there, so what this page says of each stands apart from them: [path, in a word, what else].
export const changedRows = ({ count, files }) => [
  ...files.map(({ path, aside, target }) => (aside === null ? [path, REMOVED, ""] : [path, target === null ? "changed or new" : "now a link", `${target === null ? "" : `to ${target}, `}the new one: ${aside}`])),
  ...(count > files.length ? [[`and ${count - files.length} more, which stay as they are whatever you choose`, "", ""]] : []),
];
const changedList = (notice) => element("ul", { class: "paths changed squircle" }, ...changedRows(notice).map(([path, word, more]) =>
  element("li", {}, element("div", {}, element("code", {}, path), element("small", {}, more)), element("span", word === REMOVED ? { class: "removed" } : {}, word))));
function showChanged(session, job) {
  const ways = {
    keep: { label: "All stays here as it is, and the new ones are left aside", doIt: "Leave them aside", tone: "calm" },
    take: { label: "All of it becomes as it was there. What is here now is kept beside each as NAME.before-move", doIt: "Take them over", tone: "dangerous" },
  };
  const { node, chosen } = waysToGoOn(ways, (way) => dialog.offer(ways[way]));
  const dialog = openDialog("These came back changed", ways.keep.doIt, () => answer(job, "notice", { take: chosen() === "take" }), { tone: "calm", leave: "Later", job });
  dialog.fill(element("p", {}, `Programs on this computer do by themselves what these files say, git its hooks for example, and they aren't the same as before ${session.name} left. A removed one can have forbidden something. Look at them before it goes on here. Until you choose, it runs nowhere.`),
    changedList(job.notice), node);
}

// What a job asks him: the words in the box, and the button below them with the popup it opens.
const NEEDS = {
  approve: { words: () => "Its text waits for you", label: "Check it", open: checkText },
  confirm: { words: () => "The new session runs", label: "Look at it", open: confirmNew },
  list: { words: () => "There is more to delete than you saw", label: "Look at it", open: showNewList },
  missing: { words: ({ missing: { name, what, waits } }) => (waits ? `${name} waits for an answer itself` : what === "confirmation" ? `${name} didn't confirm` : `No word from ${name}`), label: "What now?", open: askWhatIsMissing },
  resend: { words: () => "Did the last message arrive?", label: "What now?", open: askAfterRestart },
  processes: { words: () => "Other processes would end with it", label: "Look at them", open: askAboutProcesses },
  again: { words: ({ text }) => text, label: "What now?", open: askToLookAgain },
  notice: { words: ({ text }) => text, label: "Look at them", open: showChanged },
};

const isMoved = ({ kind, handedOver, step }) => kind === "move" && (handedOver || step === "returning");
const progress = ({ step, to, bytes, of }) => (step === "carrying" && of ? `${to === null ? "Comes home" : `Goes to ${to}`}: ${sizeOf(bytes)} of ${sizeOf(of)}. ` : "");
const cancel = (job) => call("POST", `/api/jobs/${job.id}/cancel`, {}).then(({ error }) => error);
// One that broke off when the other side had it already goes on there.
const goOnMoving = ({ session, to }) => call("POST", `/api/sessions/${session}/move`, { to }).then(({ error }) => error);

// The words for the present step of a job and its buttons: {label, press}; press answers what went wrong, if anything.
export function present(session, job) {
  const question = Object.hasOwn(NEEDS, job.needs ?? "") ? NEEDS[job.needs] : null;
  const firm = isMoved(job) || job.step !== "queued" && (job.kind === "wipe" || (FIRM.includes(job.step) && !question));
  return {
    words: question?.words(job) ?? job.error ?? progress(job) + job.text,
    buttons: [
      // What failed is over; a new list shows what is still there.
      ...(job.step === "failed" && job.isDeletion ? [{ label: "Try again", press: () => void wipe(session) }] : []),
      ...(job.step === "failed" && isMoved(job) ? [{ label: "Go on", press: () => goOnMoving(job) }] : []),
      ...(question ? [{ label: question.label, press: () => question.open(session, job) }] : []),
      ...(job.canGoBack ? [{ label: "Bring this copy back", press: () => void bringBack(session, job.machine) }] : []),
      ...(firm ? [] : [{ label: "Call off", press: () => cancel(job) }]),
    ],
  };
}
