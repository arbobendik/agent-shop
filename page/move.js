import { element } from "/box.js";
import { openDialog, sizeOf } from "/dialog.js";
import { spanOf } from "/show.js";
import { call } from "/stream.js";
import { kept, section } from "/wipe.js";

const IN_TURN = ["busy", "waiting"];

export const codeList = (lines) => element("ul", { class: "paths squircle" }, ...lines.map((line) => element("li", {}, element("code", {}, line))));

// How one list is read: its parts for a popup, and whether it is to go on with its work there.
export function describe({ name, machine, to, folder, state, jobs, others, bytes, free, seconds, keep, stays }) {
  const there = to === null ? "here" : `on ${to}`;
  const sizes = [bytes && `${sizeOf(bytes)} in all`, free && `${sizeOf(free)} are free ${there}`, seconds && `about ${spanOf(seconds * 1000)} on the way`].filter(Boolean).join(", ");
  const isInTurn = IN_TURN.includes(state);
  const box = element("input", { type: "checkbox", ...(isInTurn && { checked: "" }) });
  const left = [...keep, ...stays];
  return { goesOn: () => box.checked, parts: [
    element("ul", { class: "facts-list" }, ...[
      isInTurn ? "First the end of its turn is awaited. Until the other side has everything, you can call it off at its box." : "Until the other side has everything, you can call it off at its box.",
      `Then ${name} runs only ${there}, and nobody can wake it ${to === null ? `on ${machine}` : "here"}.`,
    ].map((text) => element("li", {}, text))),
    element("label", { class: "choice squircle" }, box, element("span", {}, `It goes on with its work ${there}. ${isInTurn ? "It gets one message that it was moved." : "It did nothing just now, and the message for it has its whole conversation read anew."}`)),
    section(`Goes ${to === null ? "home" : `to ${to}`}${sizes && `: ${sizes}`}`, element("ul", { class: "paths squircle" }, element("li", {}, element("code", {}, folder), element("span", {}, "with everything in it")), element("li", {}, "Its conversation, its file history and its temporary files"))),
    ...(jobs.length ? [section("Ends with it", codeList(jobs.map(({ pid, command }) => `${command} (${pid})`)))] : []),
    ...(others.length ? [section(to === null ? `Goes on there, on ${machine}` : "Goes on here", codeList(others.map(({ name, sharesFolder }) => `${name ?? "a session that is just starting"}${sharesFolder ? ", in the same folder: from now on the two copies drift apart" : ""}`)))] : []),
    ...(left.length ? [section("Stays", ...kept(left))] : []),
  ] };
}

// Moves a session with its folder to the machine `to`, or to this computer with null. He sees first what that means.
export async function move(session, to) {
  const path = `/api/sessions/${session.id}/move`;
  let list = null;
  let shown = null;
  const dialog = openDialog(to === null ? `Move ${session.name} home?` : `Move ${session.name} to ${to}?`, "Move it",
    async () => (await call("POST", path, { to, seen: list.jobs.map(({ command }) => command), goesOn: shown.goesOn() })).error, { tone: "calm" });
  dialog.show(element("p", {}, `${session.machine ?? to} is asked what goes and whether there is room. That takes a moment.`));
  list = await call("GET", to === null ? path : `${path}?to=${encodeURIComponent(to)}`);
  if (list.error) return dialog.fail(list.error);
  shown = describe(list);
  dialog.show(...shown.parts);
  if (list.refusals.length) dialog.fail(`It can't be moved now. ${list.refusals.join(" ")}`);
  else dialog.ready();
}

// Where it can go now: [{to, words}], to: the name of a machine, or null for here.
export function movesOf(session, machines) {
  if (session.away || session.lost || (session.job && session.job.step !== "failed")) return [];
  const ready = machines.filter(({ isThere, canCarry }) => isThere && canCarry);
  if (session.machine) return ready.some(({ name }) => name === session.machine) ? [{ to: null, words: "Move home" }] : [];
  return ready.map(({ name }) => ({ to: name, words: `Move to ${name}` }));
}
