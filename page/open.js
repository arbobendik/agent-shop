import { factItems, nameParts, symbols } from "/box.js";
import { fileTold, forgetFiles, openPath, pathsShown, showFile } from "/files.js";
import { focusGraph, markOpen } from "/graph.js";
import { createLater } from "/later.js";
import { createPanel, panelOf } from "/panel.js";
import { createReader } from "/reader.js";
import { call } from "/stream.js";
import { goOn, openTile, removeTile, tilesInOrder } from "/tiles.js";

const OPEN_KEY = "open-sessions";
const ASK_AGAIN_MS = 15_000;

// The chats in the sidebar by session id: {tile, reader, panel}. Opening and closing one only concerns this page, never
// the session. A further view that a panel opened has no reader and stands here by its panel.
const views = new Map();
let stream = null;

// The service sends new entries of exactly these sessions, and changes of these files, over this page's stream.
const follow = () => stream !== null && call("POST", `/api/streams/${stream}/views`, { sessions: [...views.keys()].filter((id) => views.get(id).reader), files: pathsShown() });

function changed() {
  const shown = tilesInOrder();
  const ids = [...views].filter(([, { reader }]) => reader).sort(([, a], [, b]) => shown.indexOf(a.tile) - shown.indexOf(b.tile)).map(([id]) => id);
  localStorage.setItem(OPEN_KEY, JSON.stringify(ids));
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
  views.delete(id);
  changed();
  if (!views.size) focusGraph();
}

function add(id, name) {
  const reader = createReader(id, (path, line) => showPath(view, path, line));
  const view = { reader, panel: null, askAt: 0 };
  view.tile = openTile({ name, focus: () => focusView(view), close: () => close(idOf(view)) });
  view.later = createLater(id);
  view.tile.body.append(reader.node);
  view.tile.node.append(view.later.node);
  views.set(id, view);
}

function showPath({ tile }, path, line) {
  openPath(tile, path, line, tile, follow);
  follow();
}

const idOf = (view) => [...views].find(([, other]) => other === view)[0];
const focusView = ({ reader, panel }) => (reader && !reader.node.hidden ? reader.focus() : panel.frame.focus());

// The full view replaces the reader when it is ready and he isn't writing; the reader comes back when the panel closes.
function showPanel(view, answer) {
  view.panel = createPanel(answer, {
    place: view.tile.body,
    onReady() {
      if (!view.reader) return view.panel.show();
      view.reader.giveWay(() => {
        const focused = view.reader.node.contains(document.activeElement);
        view.panel.show();
        view.reader.node.hidden = true;
        if (focused) view.panel.frame.focus();
      });
    },
    onLeave: () => goOn(false, focusGraph, view.tile),
  });
}

async function askForPanel(id) {
  const view = views.get(id);
  view.askAt = Infinity;
  const answer = await call("POST", "/api/panels", { session: id });
  view.askAt = Date.now() + ASK_AGAIN_MS;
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

// An empty chat in this folder. No session is there before his first message. Answers what went wrong, if anything.
export async function openNew(folder) {
  const { panel, url, error } = await call("POST", "/api/panels", { folder });
  if (error) return error;
  PANEL_EVENTS.opened({ panel, url, title: "New conversation", folder });
}

const viewOf = (panel) => [...views].find(([, view]) => view.panel?.panel === panel) ?? [];

export const PANEL_EVENTS = {
  panel: (event) => panelOf(event.panel)?.receive(event),
  tile({ panel, tile }) {
    const [, view] = viewOf(panel);
    if (!view) return;
    view.panel.tile(tile);
    showFile(panel, tile, view.tile, view.panel.answer);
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
    const view = { reader: null, panel: null };
    view.tile = openTile({ name: event.title, beside: viewOf(event.beside)[1]?.tile, focus: () => focusView(view), close: () => close(key) });
    view.tile.about.textContent = view.tile.about.title = event.folder ?? "";
    views.set(key, view);
    showPanel(view, event);
    changed();
  },
  // He cleared the conversation, so the same chat goes on as another session; or a forked one has got its own.
  moved({ panel, session }) {
    const [id, view] = viewOf(panel);
    if (!view || views.has(session)) return;
    const reader = createReader(session, (path, line) => showPath(view, path, line));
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
    view.known = true;
    tile.title.replaceChildren(...nameParts(session.name, sessions.get(session.manager)?.name ?? ""));
    tile.title.title = session.name;
    tile.about.textContent = tile.about.title = session.title ?? "";
    tile.symbols.replaceChildren(...symbols(session));
    tile.facts.replaceChildren(...factItems(session));
    reader.show(session, chat);
    view.later.show(session, chat);
    offerPanel(id, view, chat);
  }
}

// A new connection. The first one brings back what was open; a later one fetches what was missed in between.
export async function reconnect(number, sessions) {
  const first = stream === null;
  stream = number;
  const ids = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]").filter((id) => sessions.has(id));
  if (first) for (const id of ids) add(id, sessions.get(id).name);
  await changed();
  for (const { reader } of views.values()) first ? reader?.earlier() : reader?.missed();
}

export const addEntry = ({ id, entry }) => views.get(id)?.reader?.add(entry);
export const settleMessage = (event) => views.get(event.id)?.reader?.settled(event);

document.addEventListener("keydown", (event) => {
  if (event.key !== "F6" && !(event.ctrlKey && event.key === "Escape")) return;
  event.preventDefault();
  goOn(event.shiftKey, focusGraph);
});
