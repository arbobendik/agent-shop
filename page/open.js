import { factItems, nameParts, symbols } from "/box.js";
import { fileTold, forgetFiles, moveFiles, openPath, pathsShown, showFile } from "/files.js";
import { focusGraph, markOpen } from "/graph.js";
import { createLater } from "/later.js";
import { createPanel, panelOf } from "/panel.js";
import { createReader } from "/reader.js";
import { createNotice } from "/slow.js";
import { call } from "/stream.js";
import { goOn, markTile, openTile, removeTile, tilesInOrder } from "/tiles.js";

const OPEN_KEY = "open-sessions";
const MOST_AWAITED = 20;
const ASK_AGAIN_MS = 15_000;
const PATIENCE_MS = 10_000;
const LOST_AGAIN_MS = 60_000;
const CUT_FOR_MS = 10_000;

// The chats in the sidebar by session id: {tile, reader, panel}. Opening and closing one only concerns this page, never
// the session. A further view that a panel opened has no reader and stands here by its panel.
const views = new Map();
let stream = null;
// Whether the full view is switched on; without it the reader is all there is.
let hasFull = false;

// The service sends new entries of exactly these sessions, and changes of these files, over this page's stream.
const follow = () => stream !== null && call("POST", `/api/streams/${stream}/views`, { sessions: [...views.keys()].filter((id) => views.get(id).reader), files: pathsShown() });

// Open before, and of a machine that isn't heard yet: they open when their session comes.
let awaited = [];

function changed() {
  const shown = tilesInOrder();
  const ids = [...views].filter(([, { reader }]) => reader).sort(([, a], [, b]) => shown.indexOf(a.tile) - shown.indexOf(b.tile)).map(([id]) => id);
  localStorage.setItem(OPEN_KEY, JSON.stringify([...ids, ...awaited]));
  markOpen(new Set(ids));
  return follow();
}

function close(id) {
  const { tile, panel } = views.get(id);
  if (panel) forgetFiles(panel.panel);
  forgetFiles(tile);
  panel?.close();
  panel?.remove();
  removeTile(tile);
  clearTimeout(views.get(id).timer);
  views.delete(id);
  changed();
  if (!views.size) focusGraph();
}

function add(id, name) {
  const reader = createReader(id, (path, line) => showPath(view, path, line), () => arrived(view));
  const view = { reader, panel: null, askAt: 0 };
  view.tile = openTile({ name, focus: () => focusView(view), close: () => close(idOf(view)) });
  view.later = createLater(id);
  addNotice(view);
  view.tile.body.append(reader.node);
  view.tile.node.append(view.later.node);
  views.set(id, view);
  expect(view);
}

// One of another machine is named with the session, or it would be taken for the file of the same path here.
function showPath(view, path, line) {
  const { tile, machine } = view;
  openPath(tile, machine ? `${idOf(view)}:${path}` : path, line, tile, follow, machine);
  follow();
}

const idOf = (view) => [...views].find(([, other]) => other === view)[0];
const focusView = ({ reader, panel }) => (reader && !reader.node.hidden ? reader.focus() : panel.frame.focus());

// Whatever the reason, a chat never stands there without a word: after a while it says that its text is missing.
const isWhole = ({ reader, panel, isTorn }) => !isTorn && (hasFull || !reader ? Boolean(panel?.isThere) : reader.hasText());
function complain(view) {
  if (isWhole(view)) return;
  const text = view.isTorn ? "A part of this chat didn't arrive." : view.reader?.hasText() ? "The full view of this chat isn't there after 10 seconds. This is the simpler one." : "This chat has no text after 10 seconds.";
  view.notice.say([text, view.reason].filter(Boolean).join(" "), Boolean(view.reader && view.panel?.isReady));
}
function expect(view) {
  clearTimeout(view.timer);
  view.notice.hide();
  view.timer = setTimeout(complain, PATIENCE_MS, view);
}
function arrived(view) {
  if (isWhole(view)) view.notice.hide();
  else if (view.notice.isShown()) complain(view);
}
function addNotice(view) {
  view.notice = createNotice({ again: () => loadAnew(view), anyway: () => replaceReader(view) });
  view.tile.body.append(view.notice.node);
}

// Only the window on the chat: the panel and the session stay as they are.
function loadAnew(view) {
  const { panel, reader } = view;
  panel?.remove();
  view.panel = null;
  view.isTorn = false;
  expect(view);
  if (!reader) return showPanel(view, panel);
  reader.stay();
  if (!reader.hasText()) reader.earlier();
  if (hasFull) askForPanel(idOf(view));
}

// How much this page has heard of each panel. After a break the service says how much there was: a chat that missed something
// would wait for it for ever, so its window is loaded anew. So does one that couldn't say something itself (`cutAt`).
let heard = new Map();
export function noteHeard({ type, panel }) {
  if (["closed", "renewed"].includes(type)) heard.delete(panel);
  else if (panel) heard.set(panel, (heard.get(panel) ?? 0) + 1);
}
export function compareHeard({ panels }) {
  const before = heard;
  heard = new Map(Object.entries(panels));
  // This also comes when another machine is heard again: the chats that it couldn't open then.
  for (const [id, view] of [...views]) if (!view.panel && view.isCut && hasFull) askForPanel(id);
  for (const view of [...views.values()]) if (view.panel && (view.panel.cutAt || before.get(view.panel.panel) !== heard.get(view.panel.panel))) loadAnew(view);
}

function replaceReader(view) {
  view.reader.giveWay(() => {
    const focused = view.reader.node.contains(document.activeElement);
    view.panel.show();
    view.notice.hide();
    view.reader.node.hidden = true;
    if (focused) view.panel.frame.focus();
  });
}
// The full view replaces the reader when its conversation is there and he isn't writing; the reader comes back when the panel closes.
function showPanel(view, answer) {
  if (view.renewed) moveFiles(view.renewed, answer.panel);
  view.renewed = null;
  view.panel = createPanel(answer, {
    chat: () => idOf(view),
    place: view.tile.body,
    onReady() {
      view.panel.isReady = true;
      if (view.reader) return;
      view.panel.isThere = true;
      view.panel.show();
      arrived(view);
    },
    onLoaded() {
      if (!view.reader) return;
      view.panel.isThere = true;
      arrived(view);
      replaceReader(view);
    },
    // Once by itself; when that doesn't help either, it says so and he decides.
    onLost() {
      const isAgain = Date.now() - (view.lostAt ?? 0) < LOST_AGAIN_MS;
      view.lostAt = Date.now();
      if (!isAgain) return loadAnew(view);
      view.isTorn = true;
      complain(view);
    },
    onLeave: () => goOn(false, focusGraph, view.tile),
  });
}

async function askForPanel(id) {
  const view = views.get(id);
  view.askAt = Infinity;
  view.isCut = false;
  if (!view.notice.isShown()) expect(view);
  const answer = await call("POST", "/api/panels", { session: id });
  view.askAt = Date.now() + ASK_AGAIN_MS;
  view.reason = answer.error;
  view.isCut = Boolean(answer.isCut);
  if (answer.error) view.reader.say(answer.error);
  if (answer.panel && views.get(id) === view && !view.panel) showPanel(view, answer);
}

// Every session has the full view, whoever runs it. Asking for it starts nothing.
function offerPanel(id, view, chat) {
  if (!chat) view.askAt = 0;
  else if (!view.panel && Date.now() >= view.askAt) askForPanel(id);
}

// The full view goes, the reader stands in its place again.
function endPanel(view) {
  forgetFiles(view.panel.panel);
  view.panel.remove();
  view.panel = null;
  view.askAt = Date.now() + ASK_AGAIN_MS;
  view.reader?.stay();
  follow();
}

// An empty chat in the folder of this session, on its machine. No session is there before his first message. Answers what went wrong, if anything.
export async function openNew({ id, folder, machine }) {
  const { panel, url, error } = await call("POST", "/api/panels", { folder, ...(machine && { near: id }) });
  if (error) return error;
  PANEL_EVENTS.opened({ panel, url, title: "New conversation", folder, machine });
}

const viewOf = (panel) => [...views].find(([, view]) => view.panel?.panel === panel) ?? [];

export const PANEL_EVENTS = {
  panel: (event) => panelOf(event.panel)?.receive(event),
  tile({ panel, tile }) {
    const [, view] = viewOf(panel);
    if (!view) return;
    view.panel.tile(tile);
    showFile(panel, tile, view.tile, view.panel.answer, view.machine);
    if (["file", "close"].includes(tile.kind)) follow();
  },
  file: fileTold,
  clipboard: ({ panel, text }) => panelOf(panel)?.clipboard(text),
  reveal: ({ panel }) => panelOf(panel)?.reveal(),
  title({ panel, title }) {
    const [, view] = viewOf(panel);
    if (view && !view.reader) view.tile.title.textContent = title;
  },
  opened(event) {
    const key = `panel ${event.panel}`;
    if (views.has(key)) return focusView(views.get(key));
    const view = { reader: null, panel: null, machine: event.machine };
    view.tile = openTile({ name: event.title, beside: viewOf(event.beside)[1]?.tile, focus: () => focusView(view), close: () => close(key) });
    view.tile.about.textContent = view.tile.about.title = event.folder ?? "";
    markTile(view.tile, event.machine);
    views.set(key, view);
    addNotice(view);
    expect(view);
    showPanel(view, event);
    changed();
  },
  // He cleared the conversation, so the same chat goes on as another session; or a forked one has got its own.
  moved({ panel, session }) {
    const [id, view] = viewOf(panel);
    if (!view || views.has(session)) return;
    const reader = createReader(session, (path, line) => showPath(view, path, line), () => arrived(view));
    const later = createLater(session);
    reader.node.hidden = true;
    view.reader?.node.remove();
    view.tile.body.append(reader.node);
    view.later?.node.remove();
    view.tile.node.append(later.node);
    Object.assign(view, { reader, later, known: false });
    views.delete(id);
    views.set(session, view);
    changed().then(reader.earlier);
  },
  // Its background process went for one with newer code. The chat opens again there.
  renewed({ panel }) {
    const [id, view] = viewOf(panel);
    if (!view) return;
    if (!view.reader) return close(id);
    view.renewed = panel;
    loadAnew(view);
  },
  closed({ panel, reason, held }) {
    const [id, view] = viewOf(panel);
    if (!view) return;
    endPanel(view);
    if (!view.reader) return close(id);
    if (reason) view.reader.say(held ? `Now held by another process, ${held.pid}` : reason);
  },
};

export async function openSession({ id, name }) {
  if (views.has(id)) return views.get(id).tile.focus();
  add(id, name);
  const { tile, reader } = views.get(id);
  const following = changed();
  // One step later its message box stands there, so that his first key already lands in it.
  await null;
  tile.focus();
  await following;
  await reader.earlier();
}

// Called with every change and with the clock: the bar above each chat shows what the box shows.
export function showOpen(sessions, chat) {
  hasFull = chat;
  for (const [id, view] of views) {
    const { tile, reader } = view;
    const session = sessions.get(id);
    // A new session may not be known here yet; one that was and isn't any more has been deleted.
    if (!session && !view.known) continue;
    if (!session) {
      if (view.panel) endPanel(view);
      reader?.gone();
      view.later?.show(null);
      continue;
    }
    Object.assign(view, { known: true, machine: session.machine });
    tile.title.replaceChildren(...nameParts(session.name, sessions.get(session.manager)?.name ?? ""));
    tile.title.title = session.name;
    tile.about.textContent = tile.about.title = session.title ?? "";
    markTile(tile, session.machine);
    tile.symbols.replaceChildren(...symbols(session));
    tile.facts.replaceChildren(...factItems(session));
    reader.show(session, chat);
    view.later.show(session, chat);
    // Its machine was heard all the time, or is again and the page didn't see it.
    if (view.panel?.cutAt && !session.away && Date.now() - view.panel.cutAt > CUT_FOR_MS) loadAnew(view);
    offerPanel(id, view, chat);
  }
}

// A new connection. The first one brings back what was open; a later one fetches what was missed in between.
export async function reconnect(number, sessions, machines = []) {
  const first = stream === null;
  stream = number;
  const open = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
  const ids = open.filter((id) => sessions.has(id));
  if (first && machines.length) awaited = open.filter((id) => !sessions.has(id)).slice(-MOST_AWAITED);
  if (first) for (const id of ids) add(id, sessions.get(id).name);
  await changed();
  for (const { reader } of views.values()) first ? reader?.earlier() : reader?.missed();
}

// One of them has come.
export function openAwaited({ id, name }) {
  if (!awaited.includes(id)) return;
  awaited = awaited.filter((other) => other !== id);
  if (views.has(id)) return;
  add(id, name);
  changed().then(() => views.get(id)?.reader.earlier());
}

export const missedIn = ({ id }) => views.get(id)?.reader?.missed();
export const addEntry = ({ id, entry }) => views.get(id)?.reader?.add(entry);
export const settleMessage = (event) => views.get(event.id)?.reader?.settled(event);

document.addEventListener("keydown", (event) => {
  if (event.key !== "F6" && !(event.ctrlKey && event.key === "Escape")) return;
  event.preventDefault();
  goOn(event.shiftKey, focusGraph);
});
