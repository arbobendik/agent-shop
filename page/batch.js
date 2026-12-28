import { element, STATES } from "/box.js";
import { openDialog, sizeOf } from "/dialog.js";
import { select } from "/selection.js";
import { call } from "/stream.js";
import { describe } from "/wipe.js";

const many = (sessions) => (sessions.length === 1 ? sessions[0].name : `${sessions.length} sessions`);

// One session of several: name, state, manager and size in a line; what goes and what stays unfolds with a click. What he is to
// choose about a shared .agent folder stands open below the line.
function oneOf(entry, changed) {
  const size = element("span", { class: "size" });
  const { facts, choice, goes, stays, bytes, sharedAgentFolder } = describe(entry, {}, () => {
    size.textContent = sizeOf(bytes());
    changed();
  });
  size.textContent = sizeOf(bytes());
  const node = element("li", { class: "one-of squircle" },
    element("details", {},
      element("summary", {}, element("b", {}, entry.name), ` ${STATES[entry.state].toLowerCase()}, ${entry.manager ? `manager ${entry.manager.name}` : "no manager"}`, size),
      facts, goes, stays),
    ...(choice ? [choice] : []));
  return { node, bytes, order: () => ({ id: entry.id, digest: entry.digest, sharedAgentFolder: sharedAgentFolder() }) };
}

// One popup for all: exactly the sessions it lists are deleted, in this order, whatever is selected meanwhile.
export async function wipeAll(sessions) {
  let orders = () => [];
  const dialog = openDialog(`Delete ${many(sessions)} for good?`, "Delete for good", async () => {
    const { error } = await call("POST", "/api/batches", { kind: "wipe", sessions: orders() });
    if (!error) select([]);
    return error;
  });
  const { error, sessions: entries } = await call("POST", "/api/batches/list", { kind: "wipe", ids: sessions.map(({ id }) => id) });
  if (error) return dialog.fail(error);
  const total = element("p", {});
  const showTotal = () => (total.textContent = `${sizeOf(all.reduce((sum, { bytes }) => sum + bytes(), 0))} in all. They go one after the other, in this order.`);
  const refused = entries.filter((entry) => entry.error);
  const all = entries.filter((entry) => !entry.error).map((entry) => oneOf(entry, () => showTotal()));
  orders = () => all.map(({ order }) => order());
  showTotal();
  dialog.show(
    ...(all.length ? [total, element("ul", { class: "all-of" }, ...all.map(({ node }) => node))] : []),
    ...(refused.length ? [element("section", {}, element("h3", {}, `Not deleted (${refused.length})`),
      element("ul", { class: "failures" }, ...refused.map(({ name, error }) => element("li", {}, element("b", {}, name), `: ${error}`))))] : []));
  if (!all.length) return;
  const those = refused.length ? `${all.length} of ${entries.length} sessions` : many(entries);
  dialog.offer({ doIt: `Delete ${those} for good`, tone: "dangerous", title: `Delete ${those} for good?` });
  dialog.ready();
}

const KINDS = { wipe: { doing: "Deleting", done: "deleted", again: wipeAll } };
const WORDS = { works: "under way", asks: "asking you", waits: "waiting", failed: "not", off: "called off" };

const answered = (answer) => answer.then(({ error }) => error);

// How a batch stands, as a line of the bar: call off what still can be, look again at what failed, close it once it is over.
export function batchLine({ id, kind, isOver, text, members }) {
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
      ...(failed.length && { again: { words: `Try again for ${failed.length}`, press: () => void again(failed) } }),
      close: { words: "Close", press: () => answered(call("DELETE", `/api/batches/${id}`)) },
    } : { stop: { words: "Call off the rest", press: () => answered(call("POST", `/api/batches/${id}/cancel`, {})) } },
  };
}
