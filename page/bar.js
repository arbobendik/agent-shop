import { ACTIONS } from "/actions.js";
import { keepAim } from "/aim.js";
import { batchLine, copyAll, swapAll, wipeAll } from "/batch.js";
import { element, icon } from "/box.js";
import { focusGraph, tellFrom } from "/graph.js";
import { allMachines } from "/machines.js";
import { openMenu } from "/menu.js";
import { moveAll, targetsOf, wordsFor } from "/move-all.js";
import { toldApart } from "/names.js";
import { createLine } from "/news.js";
import { createRounds, isOver, standing } from "/rounds.js";
import { select } from "/selection.js";
import { call } from "/stream.js";

const KEPT = "rounds";
const OUTCOME_MS = 8000;
// As long as leaving the page may take; if it stays after all, the rest is sent then.
const LEAVING_MS = 5000;
const FOR_ALL = ACTIONS.filter(({ forAll }) => forAll);
// These ask first, in one popup for all; the others are words that go at once.
const ASKS_FIRST = { wipe: wipeAll, copy: copyAll, swap: swapAll };

const BAR = document.querySelector("#bar");
const news = element("ul", { class: "news squircle", role: "status", hidden: "" });
const count = element("strong", {});
const buttons = FOR_ALL.map(({ name, symbol, label, forAll }) => {
  const button = element("button", { class: `${name} squircle`, title: `${label}: all selected` }, icon(symbol), forAll);
  button.addEventListener("click", () => (ASKS_FIRST[name] ? ASKS_FIRST[name](chosen.map(({ id }) => id), known) : rounds.start(name, toldApart(chosen))));
  return button;
});
// Only there when a machine can be moved to; off when none of those selected can go anywhere.
const move = element("button", { class: "move squircle", title: "Move to another machine or home: all selected" }, icon("machine"), "Move");
move.addEventListener("click", () => {
  const targets = targetsOf(chosen, allMachines()).map((target) => [wordsFor(target), () => moveAll(target.ids, known, target.to)]);
  if (targets.length === 1) return targets[0][1]();
  const { left, top } = move.getBoundingClientRect();
  openMenu("Where to?", Object.fromEntries(targets), left, top);
});
const none = element("button", { class: "none squircle", title: "Select none (Escape)" }, "None");
const row = element("div", { class: "for-all squircle" }, count, ...buttons, move, none);
BAR.append(element("div", { class: "frame squircle" }, news), element("div", { class: "frame squircle" }, row));
none.addEventListener("click", () => {
  select([]);
  focusGraph();
});
// Neither a drag nor the wheel over the bar is meant for the graph below it.
for (const type of ["pointerdown", "wheel"]) BAR.addEventListener(type, (event) => event.stopPropagation());

let chosen = [];
// All sessions the page knows, by id.
let known = new Map();
let told = [];
// What the service does for several, by its id; what is over, too, until he closes it.
const batches = new Map();
const lines = new Map();

// The buttons for all keep their place whatever the news say; these stand above them, the newest on top.
const showOrHide = () => (BAR.hidden = !chosen.length && !lines.size);

const lineOf = (round) => {
  const failed = round.rows.filter(({ state }) => state === "failed");
  return {
    id: round.id,
    text: `${FOR_ALL.find(({ name }) => name === round.kind).label}: ${standing(round)}`,
    failures: round.rows.filter(({ text }) => text),
    buttons: {
      ...(isOver(round) && failed.length && { again: { words: `Try again for ${failed.length}`, press: () => rounds.again(round.id) } }),
      ...(isOver(round) && { close: { words: "Close", press: () => rounds.close(round.id) } }),
    },
  };
};

function showNews() {
  const all = [...told.map(lineOf), ...[...batches.values()].map((batch) => batchLine(batch, known))];
  for (const id of [...lines.keys()].filter((id) => !all.some((line) => line.id === id))) {
    lines.get(id).node.remove();
    lines.delete(id);
  }
  for (const next of all) {
    if (!lines.has(next.id)) {
      lines.set(next.id, createLine(next.id));
      news.prepend(lines.get(next.id).node);
    }
    lines.get(next.id).update(next);
  }
  news.hidden = !lines.size;
  showOrHide();
}

const closing = new Set();
function showRounds(all) {
  told = all;
  sessionStorage.setItem(KEPT, JSON.stringify(told));
  keepAim(showNews);
  for (const { id, rows } of told.filter(({ id }) => !closing.has(id))) {
    if (!rows.every(({ state }) => state === "done")) continue;
    closing.add(id);
    setTimeout(() => rounds.close(id), OUTCOME_MS);
  }
}

const rounds = createRounds({
  tell: tellFrom,
  ask: (id, kind, key, since) => call("GET", `/api/sessions/${id}/message/${key}?${new URLSearchParams({ kind, since })}`),
  changed: showRounds,
}, JSON.parse(sessionStorage.getItem(KEPT) ?? "[]"));
rounds.resume();
addEventListener("beforeunload", () => {
  rounds.hold(true);
  setTimeout(() => rounds.hold(false), LEAVING_MS);
});
export function showBatch(batch) {
  if (batch.isGone) batches.delete(batch.id);
  else batches.set(batch.id, batch);
  showNews();
}
export function showBatches(all) {
  batches.clear();
  for (const batch of all) batches.set(batch.id, batch);
  showNews();
}
export const settleRounds = (event) => rounds.settled(event);

// What stands in the bar: these sessions, and the buttons if they are switched on.
export function showBar(ids, switchedOn, sessions) {
  const words = `${ids.length} selected`;
  known = sessions;
  chosen = ids.map((id) => sessions.get(id));
  count.title = toldApart(chosen).map(({ name }) => name).join("\n");
  move.disabled = !targetsOf(chosen, allMachines()).length;
  const canMove = switchedOn && allMachines().some(({ canCarry }) => canCarry);
  if (count.textContent === words && move.hidden === !canMove && buttons.every((button) => button.hidden === !switchedOn)) return;
  keepAim(() => {
    count.textContent = words;
    row.parentElement.classList.toggle("empty", !chosen.length);
    for (const button of buttons) button.hidden = !switchedOn;
    move.hidden = !canMove;
    showOrHide();
  });
}
