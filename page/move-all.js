import { many, refusals } from "/batch.js";
import { element, STATES } from "/box.js";
import { openDialog, sizeOf } from "/dialog.js";
import { describe, movesOf } from "/move.js";
import { toldApart } from "/names.js";
import { select } from "/selection.js";
import { spanOf } from "/show.js";
import { call } from "/stream.js";

// Each list is asked of the other machine, too, which can take long.
const AT_ONCE = 3;
const LEAST_LEFT = 0.1;

// Where those selected can go: [{to, ids}], to: null for here.
export function targetsOf(sessions, machines) {
  const all = sessions.flatMap((session) => movesOf(session, machines).map(({ to }) => ({ to, id: session.id })));
  return [...Map.groupBy(all, ({ to }) => to)].map(([to, those]) => ({ to, ids: those.map(({ id }) => id) }));
}
export const wordsFor = ({ to, ids }) => (to === null ? `Move ${ids.length} home` : `Move ${ids.length} to ${to}`);

async function listsOf(ids, to, heard) {
  const lists = [];
  const left = [...ids.entries()];
  const work = async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      lists[next[0]] = { id: next[1], ...await call("GET", `/api/sessions/${next[1]}/move${to === null ? "" : `?to=${encodeURIComponent(to)}`}`) };
      heard(lists.filter(Boolean).length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return lists;
}

function oneOf(list, session) {
  const { parts, goesOn } = describe(list);
  const ends = list.jobs.length && `, ends ${list.jobs.length} ${list.jobs.length === 1 ? "process" : "processes"}`;
  const node = element("li", { class: "one-of squircle" }, element("details", {}, element("summary", {}, element("b", {}, session.name), ` ${STATES[session.state].toLowerCase()}`, ends || "", element("span", { class: "size" }, list.bytes ? sizeOf(list.bytes) : "")), ...parts));
  return { node, order: () => ({ id: list.id, seen: list.jobs.map(({ command }) => command), goesOn: goesOn() }) };
}

// One popup for all that go to the same place, and one click.
export async function moveAll(ids, sessions, to) {
  const all = toldApart(ids.map((id) => sessions.get(id)).filter(Boolean));
  const title = (those) => (to === null ? `Move ${those} home?` : `Move ${those} to ${to}?`);
  let orders = [];
  const dialog = openDialog(title(many(all)), "Move them", async () => {
    const { error } = await call("POST", "/api/batches/move", { to, sessions: orders.map((order) => order()) });
    if (!error) select([]);
    return error && all.reduce((text, { id, name }) => text.replaceAll(id, name), error);
  }, { tone: "calm" });
  const state = element("p", { role: "status" });
  const heard = (count) => (state.textContent = `For each it is asked what goes and whether there is room: ${count} of ${all.length}.`);
  heard(0);
  dialog.show(state);
  const lists = await listsOf(all.map(({ id }) => id), to, heard);
  const why = ({ error, refusals: reasons }) => error ?? (reasons.length ? reasons.join(" ") : null);
  const named = lists.map((list, place) => ({ list, session: all[place], error: why(list) }));
  const going = named.filter(({ error }) => !error);
  const those = going.map(({ list, session }) => oneOf(list, session));
  orders = those.map(({ order }) => order);
  const sum = (key) => going.reduce((total, { list }) => total + (list[key] ?? 0), 0);
  const free = Math.min(...going.map(({ list }) => list.free ?? Infinity));
  const sizes = [sum("bytes") && `${sizeOf(sum("bytes"))} in all`, sum("seconds") && `about ${spanOf(sum("seconds") * 1000)} on the way`].filter(Boolean);
  dialog.show(...(going.length ? [
    element("p", {}, `${sizes.length ? `${sizes.join(", ")}. ` : ""}They go one after the other, in this order, each after the end of its turn. Until the other side has all of a session, it can be called off at its box, or all together in the bar.`),
    element("ul", { class: "all-of" }, ...those.map(({ node }) => node))] : []), ...refusals("Not moved", named.filter(({ error }) => error).map(({ session, error }) => ({ name: session.name, error }))));
  const isTooMuch = sum("bytes") > free * (1 - LEAST_LEFT);
  if (isTooMuch) dialog.fail(`There isn't room for all of them: ${sizeOf(free)} are free. Select fewer.`);
  dialog.offer({ doIt: "Move them", tone: "calm", title: title(going.length < all.length ? `${going.length} of ${all.length} sessions` : many(all)), can: going.length > 0 && !isTooMuch });
}
