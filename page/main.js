import "/squircle.js";
import { keepAim } from "/aim.js";
import { showAsks } from "/asks.js";
import { followPicture, openBoxPicture } from "/box-picture.js";
import { settleRounds, showBar, showBatch, showBatches } from "/bar.js";
import { closeAnswered } from "/dialog.js";
import { giveUpDrawing } from "/draw.js";
import { element, icon, look, STATES, TROUBLE } from "/box.js";
import { fit, focusBox, markFound, markSelected, onMenu, onOpen, settleAction, showBox, showSession, showSessions, switchActions, switchDrawing, zoomStep } from "/graph.js";
import { allMachines, locate, setMachines, showMachines } from "/machines.js";
import { chooseManager, openMenu } from "/menu.js";
import { move, movesOf } from "/move.js";
import { toldApart } from "/names.js";
import { addEntry, compareHeard, missedIn, noteHeard, openAwaited, openNew, openSession, PANEL_EVENTS, reconnect, settleMessage, showOpen } from "/open.js";
import { allSelected, keepSelected, onSelected, select } from "/selection.js";
import { hasNewSecret, listen } from "/stream.js";

const CLOCK_MS = 15_000;
const SHOWS_ENDED = "shows-ended";
const OFF = {
  "false false": "Read-only for now: messages and the buttons are not switched on yet",
  "true false": "The five buttons are not switched on yet",
  "false true": "Messages are not switched on yet",
  "true true": "",
};
const CONNECTION = { lost: "Connection to the service lost, trying again", refused: "The service refuses this page, trying again" };

const measureDot = () => document.documentElement.style.setProperty("--dot", `${1 / devicePixelRatio}px`);
measureDot();
addEventListener("resize", measureDot);

const find = (id) => document.querySelector(`#${id}`);
const [COUNTS, NOTICE, FOUND, SEARCH, SHOW_ENDED, NEWS, SELECT] = ["counts", "notice", "found", "search", "show-ended", "news", "select"].map(find);

const sessions = new Map();
const shown = new Set();
let connection = "open";
let chat = false;
let buttons = false;
// Kept over a reload, so that ended sessions he has selected are still there.
let showsEnded = sessionStorage.getItem(SHOWS_ENDED) === "yes";

const leads = (id) => [...sessions.values()].some((session) => session.manager === id);
const belongs = (session) => session.state !== "ended" || session.job || session.lost || session.manager !== null || leads(session.id);
const isShown = (session) => belongs(session) || showsEnded;
const shownSessions = () => [...sessions.values()].filter((session) => shown.has(session.id));
const managerOf = (session) => sessions.get(session.manager) ?? null;

function matches(session) {
  const text = [session.name, session.title, session.folder, session.id, session.machine, session.away ? "Away" : STATES[session.state], TROUBLE[session.trouble?.kind]].join(" ").toLowerCase();
  return SEARCH.value.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

// A click on a counter goes to the next box in this state, a question of a copy or swap first.
const COUNTERS = new Map(Object.entries(STATES).map(([state, word]) => {
  const number = element("span", {});
  const button = element("button", { class: "squircle", title: `${word}: go to the next one` }, element("span", { class: state }, icon(state)), number, element("span", { class: "what" }, word.toLowerCase()));
  let last = null;
  button.addEventListener("click", () => {
    const those = shownSessions().filter((session) => look(session) === state).sort((a, b) => Boolean(b.job?.needs) - Boolean(a.job?.needs)).map(({ id }) => id);
    last = those[(those.indexOf(last) + 1) % those.length];
    showBox(last);
  });
  COUNTS.append(element("li", {}, button));
  return [state, { button, number }];
}));

function showSelected() {
  markSelected();
  showBar(allSelected().filter((id) => shown.has(id)), buttons, sessions);
}
onSelected(showSelected);

function showHeader() {
  const looks = shownSessions().map(look);
  for (const [state, { button, number }] of COUNTERS) {
    const count = looks.filter((other) => other === state).length;
    number.textContent = count;
    button.disabled = !count;
  }
  showAsks([...sessions.values()], showBox);
  showMachines(shownSessions());
  nameInNews();
  NOTICE.textContent = NOTICE.title = CONNECTION[connection] ?? OFF[`${chat} ${buttons}`];
  const ended = [...sessions.values()].filter((session) => !belongs(session)).length;
  SHOW_ENDED.hidden = !ended;
  SHOW_ENDED.textContent = `${showsEnded ? "Hide" : "Show"} ${ended} ended`;
  const found = SEARCH.value ? [...sessions.values()].filter(matches) : [];
  const hidden = found.filter((session) => !shown.has(session.id)).length;
  FOUND.textContent = SEARCH.value ? `${found.length - hidden} found${hidden ? `, ${hidden} more among the ended` : ""}` : "";
  markFound((id) => matches(sessions.get(id)));
  showSelected();
  showOpen(sessions, chat);
}

function showEverything() {
  for (const session of sessions.values()) if (isShown(session)) shown.add(session.id);
  showSessions(shownSessions());
  // Who isn't on the graph can't be selected: nothing happens to anyone he doesn't see.
  keepSelected((id) => shown.has(id));
  showHeader();
}

// Those alive by name, then the ended ones, the latest first.
const isEnded = ({ state }) => state === "ended";
const byOrder = (a, b) => isEnded(a) - isEnded(b)
  || (isEnded(a) ? b.lastActivity - a.lastActivity : a.name.localeCompare(b.name, "en", { numeric: true }));

// How a longer work ended; it stands there until he closes it. A click on it leads to the new session, if there is one.
let news = { text: "", id: null };
// Named as its box is now: a session can be seen only after the news of it, and has another name once it has ended.
function nameInNews() {
  const { text, id } = news;
  const session = id && toldApart([...sessions.values()]).find((one) => one.id === id);
  const words = session ? text.replaceAll(id, session.name) : text;
  const [line] = NEWS.children;
  NEWS.hidden = !text;
  if (line.textContent !== words || Boolean(line.firstElementChild) !== Boolean(session)) line.replaceChildren(session ? element("button", {}, words) : words);
}
function showNews(text, id = null) {
  news = { text, id };
  nameInNews();
}
NEWS.firstElementChild.addEventListener("click", ({ target }) => {
  const { id } = news;
  if (!target.matches("button") || !sessions.has(id)) return;
  // It can have ended, and ended ones are mostly hidden.
  if (!shown.has(id)) {
    shown.add(id);
    showEverything();
  }
  showBox(id);
});
NEWS.lastElementChild.addEventListener("click", () => showNews(""));

function settle(event) {
  settleMessage(event);
  settleAction(event);
  settleRounds(event);
}

const EVENTS = {
  ...PANEL_EVENTS,
  entry: addEntry,
  missed: missedIn,
  said: compareHeard,
  delivered: settle,
  undelivered: settle,
  sessions(event) {
    setMachines(event.machines);
    const present = new Set(event.sessions.map((session) => session.id));
    for (const id of [...sessions.keys()].filter((id) => !present.has(id))) {
      sessions.delete(id);
      shown.delete(id);
    }
    for (const session of event.sessions.map(locate).sort(byOrder)) {
      sessions.set(session.id, session);
      followPicture(session);
    }
    chat = event.chat === true;
    buttons = event.buttons === true;
    switchActions(buttons);
    showBatches(event.batches ?? []);
    showEverything();
    reconnect(event.stream, sessions, event.machines).then(() => showOpen(sessions, chat));
  },
  session({ session }) {
    const before = sessions.get(session.id);
    sessions.set(session.id, locate(session));
    openAwaited(session);
    followPicture(session);
    const wasShown = shown.has(session.id);
    if (isShown(session)) shown.add(session.id);
    if (!shown.has(session.id)) return showHeader();
    if (!wasShown || before.manager !== session.manager) return showEverything();
    showSession(session, managerOf(session));
    showHeader();
  },
  machines(event) {
    setMachines(event.machines);
    for (const session of [...sessions.values()].map(locate)) followPicture(session);
    showEverything();
  },
  batch: ({ batch }) => showBatch(batch),
  // The work on a session that is gone by now says its end on top of the page; that on several says it in the bar.
  // machine: the one that says it, if not this one.
  job({ job, machine }) {
    closeAnswered(job);
    const session = sessions.get(job.session);
    if (!job.batch && ["done", "failed"].includes(job.step)) showNews(`${machine ? `On ${machine}: ` : ""}${job.error ? `${job.name}: ${job.error}` : job.text}`, job.newSession);
    if (!session) return;
    session.job = job.step === "done" ? null : job;
    if (!shown.has(session.id) && isShown(session)) return showEverything();
    if (shown.has(session.id)) showSession(session, managerOf(session));
    showHeader();
  },
  gone({ id }) {
    sessions.delete(id);
    shown.delete(id);
    showEverything();
  },
};

SHOW_ENDED.addEventListener("click", () => {
  showsEnded = !showsEnded;
  sessionStorage.setItem(SHOWS_ENDED, showsEnded ? "yes" : "no");
  shown.clear();
  showEverything();
  fit(shownSessions());
});
SEARCH.addEventListener("input", showHeader);
SEARCH.addEventListener("keydown", (event) => {
  const first = shownSessions().find(matches);
  if (event.key !== "Enter" || !first) return;
  // Otherwise the same key would press the button of the box that gets the focus.
  event.preventDefault();
  focusBox(first.id);
});
find("fit").addEventListener("click", ({ target }) => fit(shownSessions(), target.getAttribute("aria-pressed") === "false"));
find("zoom-in").addEventListener("click", () => zoomStep(1));
find("zoom-out").addEventListener("click", () => zoomStep(-1));
function openChat(id) {
  openSession(sessions.get(id));
  showOpen(sessions, chat);
}
const openPicture = (id) => openBoxPicture(sessions.get(id));
onOpen(openChat, openPicture);
onMenu((id, x, y) => {
  const session = sessions.get(id);
  openMenu(session.name, {
    "Open the chat": () => openChat(id),
    ...(session.show.picture && { "Open its picture": () => openPicture(id) }),
    ...(chat && session.folder && !session.away && { [`New conversation in its folder${session.machine ? ` on ${session.machine}` : ""}`]: () => openNew(session).then((error) => error && showNews(error)) }),
    ...(buttons && { "Choose its manager": () => chooseManager(session, shownSessions().filter((other) => other !== session)), ...Object.fromEntries(movesOf(session, allMachines()).map(({ to, words }) => [words, () => move(session, to)])) }),
  }, x, y);
});
const switchSelecting = (on) => {
  SELECT.setAttribute("aria-pressed", String(on));
  switchDrawing(on);
};
const selects = () => SELECT.getAttribute("aria-pressed") === "true";
SELECT.addEventListener("click", () => switchSelecting(!selects()));

// Keys for the graph as a whole, wherever the focus is, unless something else has a use for them there.
const TAKEN = "input, textarea, select, dialog, [contenteditable], [role=menu], #tiles";
document.addEventListener("keydown", (event) => {
  const { key, target, ctrlKey, metaKey, altKey, repeat } = event;
  if (altKey || repeat || event.defaultPrevented || target.closest(TAKEN) || document.querySelector("dialog[open]")) return;
  if ((ctrlKey || metaKey) && key.toLowerCase() === "a") {
    event.preventDefault();
    select(shownSessions().filter(matches).map(({ id }) => id));
  }
  if (ctrlKey || metaKey) return;
  if (key.toLowerCase() === "s") switchSelecting(!selects());
  if (key !== "Escape" || giveUpDrawing()) return;
  switchSelecting(false);
  select([]);
});
document.addEventListener("open-session", ({ detail }) => openChat(detail));
setInterval(() => {
  shownSessions().forEach((session) => showSession(session, managerOf(session)));
  showOpen(sessions, chat);
}, CLOCK_MS);

listen((event) => {
  noteHeard(event);
  // What comes from the service may move boxes and buttons while his pointer rests on one.
  keepAim(() => EVENTS[event.type]?.(event));
}, (state) => {
  connection = state;
  document.body.classList.toggle("lost", state !== "open");
  showHeader();
  // A service started anew has a new secret, which comes with the page: load it again, as often as that happens.
  if (state === "refused") hasNewSecret().then((is) => is && location.reload());
});
