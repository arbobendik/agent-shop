import { ACTIONS } from "/actions.js";
import { element, icon } from "/box.js";
import { focusGraph, tellFrom } from "/graph.js";
import { createRounds, isOver, standing } from "/rounds.js";
import { select } from "/selection.js";

const KEPT = "rounds";
const OUTCOME_MS = 8000;
const FOR_ALL = ACTIONS.filter(({ forAll }) => forAll);

const BAR = document.querySelector("#bar");
const news = element("ul", { class: "rounds", role: "status" });
const count = element("strong", {});
const buttons = FOR_ALL.map(({ name, symbol, label, forAll }) => {
  const button = element("button", { class: `${name} squircle`, title: `${label}: all selected` }, icon(symbol), forAll);
  // The second click of a double click was meant for the first.
  button.addEventListener("click", ({ detail }) => detail < 2 && rounds.start(name, chosen));
  return button;
});
const none = element("button", { class: "none squircle", title: "Select none (Escape)" }, "None");
const row = element("div", { class: "for-all" }, count, ...buttons, none);
BAR.append(element("div", { class: "face squircle" }, news, row));
none.addEventListener("click", () => {
  select([]);
  focusGraph();
});
// Neither a drag nor the wheel over the bar is meant for the graph below it.
for (const type of ["pointerdown", "wheel"]) BAR.addEventListener(type, (event) => event.stopPropagation());

let chosen = [];
let told = [];
const closing = new WeakSet();

function press(text, act) {
  const button = element("button", { class: "squircle" }, text);
  button.addEventListener("click", act);
  return button;
}

function showRound(round) {
  const { label } = FOR_ALL.find(({ name }) => name === round.kind);
  const failed = round.rows.filter(({ state }) => state === "failed");
  return element("li", {}, element("p", {}, `${label}: ${standing(round)}`),
    ...(isOver(round) && failed.length ? [press(`Try again for ${failed.length}`, () => rounds.again(round)), press("Close", () => rounds.close(round))] : []),
    ...(failed.length ? [element("ul", { class: "failures" }, ...failed.map(({ name, text }) => element("li", {}, element("b", {}, name), `: ${text}`)))] : []));
}

function showRounds(all) {
  told = all;
  sessionStorage.setItem(KEPT, JSON.stringify(told));
  news.replaceChildren(...told.map(showRound));
  for (const round of told.filter((round) => isOver(round) && round.rows.every(({ state }) => state === "done") && !closing.has(round))) {
    closing.add(round);
    setTimeout(() => rounds.close(round), OUTCOME_MS);
  }
  BAR.hidden = !chosen.length && !told.length;
}

const rounds = createRounds(tellFrom, showRounds, JSON.parse(sessionStorage.getItem(KEPT) ?? "[]"));
rounds.show();
export const settleRounds = (event) => rounds.settled(event);

// What stands in the bar: these sessions, and the buttons if they are switched on.
export function showBar(sessions, switchedOn) {
  chosen = sessions;
  row.hidden = !chosen.length;
  count.textContent = `${chosen.length} selected`;
  count.title = chosen.map(({ name }) => name).join("\n");
  for (const button of buttons) button.hidden = !switchedOn;
  BAR.hidden = !chosen.length && !told.length;
}
