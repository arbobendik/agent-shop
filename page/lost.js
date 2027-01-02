import { element } from "/box.js";
import { openDialog } from "/dialog.js";
import { momentOf } from "/machines.js";
import { lostWords } from "/show.js";
import { call } from "/stream.js";

const pathOf = (session) => `/api/sessions/${session.id}/back`;

// What he has to know before: sentences.
export const missing = ({ machine, folder, at, since, newer }) => [
  `This is its conversation as it was at ${momentOf(at)}${since ? `, before it left at ${momentOf(since)}` : ""}. Whatever it said and did on ${machine} isn't in it.`,
  `What it changed on ${machine} isn't in its folder ${folder ?? ""} here either, except for what came here in another way, such as a push.`,
  ...(newer ? [`A later part of its conversation came here when a way home failed. It stays in ${newer}.`] : []),
];

// The second question, with what would go wrong.
function askAgain(session, copy) {
  const dialog = openDialog(`Is ${session.name} really lost there?`, "Yes, bring this copy back", async () => (await call("POST", pathOf(session), { at: copy.at })).error);
  dialog.fill(element("p", {}, `${copy.machine} says that its container doesn't exist any more. Once it is back, ${session.name} can run here again. If its container came back, for example out of a backup, it would run twice.`));
}

export async function bringBack(session, machine) {
  let copy = null;
  const dialog = openDialog(`Bring back ${session.name} as it was?`, "Bring this copy back", async () => void askAgain(session, copy), { tone: "calm" });
  dialog.show(element("p", {}, `${machine} is asked whether its container still exists. That takes a moment.`));
  copy = await call("GET", pathOf(session));
  if (copy.error) return dialog.fail(copy.error);
  dialog.fill(element("ul", { class: "facts-list" }, ...missing(copy).map((text) => element("li", {}, text))));
}

// Stands above its buttons like a job, {id, step, words, buttons}; null for every other session. A move that failed because of this says
// less than it does, one that goes on and a deletion that failed come first.
export function lostJob(session) {
  if (!session.lost || (session.job && (session.job.step !== "failed" || session.job.kind === "wipe"))) return null;
  const words = `${lostWords(session)}${session.lost.canAsk ? "" : ` ${session.lost.machine} can't be reached now.`}`;
  return { id: session.id, step: "lost", text: words, words, needs: session.lost.canAsk, buttons: session.lost.canAsk ? [{ label: "Bring this copy back", press: () => void bringBack(session, session.lost.machine) }] : [] };
}
