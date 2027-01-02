import { element, STATES } from "/box.js";
import { isNear, STARTS, stepsAhead } from "/copy.js";
import { openDialog, sizeOf } from "/dialog.js";
import { moveAll } from "/move-all.js";
import { toldApart } from "/names.js";
import { select } from "/selection.js";
import { call } from "/stream.js";
import { describe } from "/wipe.js";

export const many = (sessions) => (sessions.length === 1 ? sessions[0].name : `${sessions.length} sessions`);

const line = ({ name, state, machine }, manager) => [element("b", {}, name), ` ${STATES[state].toLowerCase()}${machine ? ` on ${machine}` : ""}, ${manager ? `manager ${manager.name}` : "no manager"}`];

// One session of several: name, state, manager and size in a line; what goes and what stays unfolds with a click. What he is to
// choose about a shared .agent folder is `choice`, which stands above the list.
function oneOf(entry, how, changed) {
  const size = element("span", { class: "size" });
  const showSize = () => (size.textContent = sizeOf(bytes()));
  const { facts, choice, goes, stays, bytes, sharedAgentFolder } = describe(entry, { ...how, machine: entry.machine }, () => {
    showSize();
    changed();
  });
  showSize();
  const node = element("li", { class: "one-of squircle" }, element("details", {}, element("summary", {}, ...line(entry, entry.manager), size), facts, goes, stays));
  return { node, choice, bytes, id: entry.id, sharedAgentFolder, order: () => ({ id: entry.id, digest: entry.digest, sharedAgentFolder: sharedAgentFolder() }) };
}

// All shared folders together at the top, where nobody has to look for them.
function folders(all, title) {
  const choices = all.map(({ choice }) => choice).filter(Boolean);
  if (!choices.length) return [];
  const keep = element("button", { class: "squircle" }, choices.length === 1 ? "Keep it" : "Keep all of them");
  keep.addEventListener("click", () => {
    for (const box of choices.map((choice) => choice.querySelector("input"))) if (box.checked) box.click();
  });
  return [element("section", { class: "folders" }, element("h3", {}, title(choices.length)), ...choices, ...(choices.some((choice) => choice.querySelector("input").checked) ? [keep] : []))];
}

export const refusals = (title, refused) => (refused.length ? [element("section", {}, element("h3", {}, `${title} (${refused.length})`),
  element("ul", { class: "failures" }, ...refused.map(({ name, error }) => element("li", {}, element("b", {}, name), `: ${error}`))))] : []);

const start = async (kind, orders) => {
  const { error } = await call("POST", "/api/batches", { kind, sessions: orders });
  if (!error) select([]);
  return error;
};

// One popup for all: exactly the sessions it lists are meant, in this order, whatever is selected meanwhile. `ask` gives the title for
// so many, `exactly` what the coloured button then says, `choice` is how each list is read, `folderTitle` heads the shared folders, `intro` what stands above them, `not` heads those that can't.
async function confirmAll(kind, ids, { ask, doIt, exactly, choice, folderTitle, intro = [], goes, not }) {
  let all = [];
  const names = new Map();
  const dialog = openDialog(ask(ids.length === 1 ? "this session" : `${ids.length} sessions`), doIt, async () => {
    const error = await start(kind, all.map(({ order }) => order()));
    // Something has changed since: he sees the new list, with what he has chosen, and decides again.
    if (error) await load();
    return error && [...names].reduce((text, [id, name]) => text.replaceAll(id, name), error);
  });
  async function load() {
    const { error, sessions: listed } = await call("POST", "/api/batches/list", { kind, ids });
    if (error) return dialog.fail(error);
    const entries = toldApart(listed);
    const chosen = new Map(all.map(({ id, sharedAgentFolder }) => [id, sharedAgentFolder()]));
    const refused = entries.filter((entry) => entry.error);
    const going = entries.filter((entry) => !entry.error);
    const total = element("p", {});
    const showTotal = () => (total.textContent = goes(sizeOf(all.reduce((sum, { bytes }) => sum + bytes(), 0))));
    for (const { id, name } of entries) if (name && !names.has(id)) names.set(id, name);
    all = going.map((entry) => oneOf(entry, { ...choice, ticked: chosen.get(entry.id) ?? choice.ticked, managerGoes: kind === "wipe" && going.some(({ id }) => id === entry.manager?.id) }, showTotal));
    showTotal();
    dialog.show(...(all.length ? [...intro, total, ...folders(all, folderTitle), element("ul", { class: "all-of" }, ...all.map(({ node }) => node))] : []), ...refusals(not, refused.map((entry) => ({ ...entry, name: names.get(entry.id) ?? entry.id }))));
    const those = refused.length ? `${all.length} of ${entries.length} sessions` : many(entries);
    dialog.offer({ doIt: exactly?.(those) ?? doIt, tone: "dangerous", title: ask(those), can: all.length > 0 });
  }
  await load();
}

export const wipeAll = (ids) => confirmAll("wipe", ids, {
  ask: (those) => `Delete ${those} for good?`, doIt: "Delete for good", exactly: (those) => `Delete ${those} for good`, choice: {}, not: "Not deleted",
  folderTitle: (count) => (count === 1 ? "1 folder was also used by ended sessions you haven't selected" : `${count} folders were also used by ended sessions you haven't selected`),
  goes: (size) => `${size} in all. They go one after the other, in this order.`,
});

const TOGETHER = "At most two run at a time, the others wait at their boxes.";
const CALL_OFF = "each can be called off at its box, or all together in the bar";
const names = (sessions) => sessions.map(({ name }) => name).join(", ");

// The steps for several, once for all: some have a manager and some haven't, and only of some the first turn can't ask.
function stepsForAll(sessions, first, vets, ...last) {
  const asking = sessions.filter(({ asks }) => asks);
  const ended = sessions.filter(({ state }) => state === "ended");
  return [
    stepsAhead(first, vets, asking.length ? `${STARTS} The first turn can't ask you when the old session asks for permission; what needs it is refused there. That holds for ${names(asking)}.` : STARTS, ...last),
    ...(ended.length ? [element("p", {}, `Ended, and woken up for this: ${names(ended)}.`)] : []),
  ];
}
// Without a manager he checks the text; those whose manager runs elsewhere are named.
function hisCheck(those, sessions) {
  const apart = those.filter((session) => session.manager && !isNear(session, sessions.get(session.manager)));
  return `Without a manager you check the text at its box.${apart.length ? ` So you do for ${names(apart)}: the manager runs on another machine and only hears what became of it.` : ""}`;
}
const found = (ids, sessions) => toldApart(ids.map((id) => sessions.get(id)).filter(Boolean));

export function copyAll(ids, sessions) {
  const all = found(ids, sessions);
  const { busy = [], those = [] } = Object.groupBy(all, ({ job }) => (job && job.step !== "failed" ? "busy" : "those"));
  const dialog = openDialog(`Copy ${busy.length ? `${those.length} of ${all.length} sessions` : many(all)}?`, "Copy", () => start("copy", those.map(({ id }) => ({ id }))), { tone: "calm" });
  dialog.show(...(those.length ? [
    ...stepsForAll(those, "Each writes an updated version of its original goal prompt, with the goals that have shifted since.",
      `Its manager vets the text and adjusts it where needed. ${hisCheck(those, sessions)}`),
    element("p", {}, `They themselves go on as before. ${TOGETHER} Until its new session starts, ${CALL_OFF}.`),
    element("ul", { class: "all-of" }, ...those.map((session) => element("li", { class: "one-of squircle" }, ...line(session, sessions.get(session.manager)))))] : []),
  ...refusals("Not copied", busy.map(({ name }) => ({ name, error: "A copy, swap, move or deletion of it is going on." }))));
  if (those.length) dialog.ready();
}

export const swapAll = (ids, sessions) => confirmAll("swap", ids, {
  ask: (those) => `Swap ${those} for new ones?`, doIt: "Swap, then delete the old ones", choice: { ticked: false, heir: true, isNeeded: true }, not: "Not swapped",
  folderTitle: (count) => (count === 1 ? "1 folder stays for the new session unless you tick it" : `${count} folders stay for the new sessions unless you tick them`),
  goes: (size) => `${size} in all go once the new sessions are confirmed.`,
  intro: [
    ...stepsForAll(found(ids, sessions), "Each recites its instructions, and only those: nothing of its progress. Its manager holds it to that.",
      `Its manager verifies the text on its own. ${hisCheck(found(ids, sessions), sessions)}`,
      "Once the manager has confirmed that the new session works, or without one you have, the old one is deleted for good, as listed below."),
    element("p", {}, `${TOGETHER} Until its new session is confirmed, ${CALL_OFF}; then nothing of it is deleted.`),
  ],
});

const KINDS = {
  wipe: { doing: "Deleting", done: "deleted", again: wipeAll },
  copy: { doing: "Copying", done: "copied", again: copyAll },
  swap: { doing: "Swapping", done: "swapped", again: swapAll },
  move: { doing: "Moving", done: "moved", again: moveAll },
};
const WORDS = { works: "under way", asks: "asking you", waits: "waiting", failed: "not", off: "called off" };

const answered = (answer) => answer.then(({ error }) => error);

// How a batch stands, as a line of the bar: call off what still can be, look again at what failed, close it once it is over.
export function batchLine({ id, kind, to, isOver, text, members: listed }, sessions) {
  const members = toldApart(listed);
  const { doing, done, again } = KINDS[kind];
  const those = (state) => members.filter((member) => member.state === state);
  const failed = those("failed");
  const standing = [`${those("done").length} of ${members.length} ${done}`, ...Object.keys(WORDS).filter((state) => those(state).length).map((state) => `${those(state).length} ${WORDS[state]}`)].join(", ");
  return {
    id,
    text: isOver ? text : `${doing}: ${standing}`,
    // At the end the service's own line names them.
    failures: isOver ? [] : failed,
    buttons: isOver ? {
      ...(failed.length && { again: { words: `Try again for ${failed.length}`, press: () => void again(failed.map((member) => member.id), sessions, to) } }),
      close: { words: "Close", press: () => answered(call("DELETE", `/api/batches/${id}`)) },
    } : { stop: { words: "Call off the rest", press: () => answered(call("POST", `/api/batches/${id}/cancel`, {})) } },
  };
}
