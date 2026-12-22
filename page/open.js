import { factItems, symbols } from "/box.js";
import { focusGraph, markOpen } from "/graph.js";
import { createReader } from "/reader.js";
import { call } from "/stream.js";
import { goOn, openTile, removeTile, tilesInOrder } from "/tiles.js";

const OPEN_KEY = "open-sessions";

// The chats in the sidebar by session id. Opening and closing one only concerns this page, never the session.
const views = new Map();
let stream = null;

// The service sends new entries of exactly these sessions over this page's stream.
const follow = () => stream !== null && call("POST", `/api/streams/${stream}/views`, { sessions: [...views.keys()] });

function changed() {
  const shown = tilesInOrder();
  const ids = [...views].sort(([, a], [, b]) => shown.indexOf(a.tile) - shown.indexOf(b.tile)).map(([id]) => id);
  localStorage.setItem(OPEN_KEY, JSON.stringify(ids));
  markOpen(new Set(ids));
  return follow();
}

function close(id) {
  removeTile(views.get(id).tile);
  views.delete(id);
  changed();
  if (!views.size) focusGraph();
}

function add(id, name) {
  const reader = createReader(id);
  const tile = openTile({ name, focus: reader.focus, close: () => close(id) });
  tile.body.append(reader.node);
  views.set(id, { tile, reader });
}

export async function openSession({ id, name }) {
  if (views.has(id)) return views.get(id).tile.focus();
  add(id, name);
  const { tile, reader } = views.get(id);
  await changed();
  tile.focus();
  await reader.earlier();
}

// Called with every change and with the clock: the bar above each chat shows what the box shows.
export function showOpen(sessions, actions) {
  for (const [id, { tile, reader }] of views) {
    const session = sessions.get(id);
    if (!session) continue;
    tile.title.textContent = session.name;
    tile.about.textContent = tile.about.title = session.title ?? "";
    tile.symbols.replaceChildren(...symbols(session));
    tile.facts.replaceChildren(...factItems(session));
    reader.show(session, actions);
  }
}

// A new connection. The first one brings back what was open; a later one fetches what was missed in between.
export async function reconnect(number, sessions) {
  const first = stream === null;
  stream = number;
  const ids = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]").filter((id) => sessions.has(id));
  if (first) for (const id of ids) add(id, sessions.get(id).name);
  await changed();
  for (const { reader } of views.values()) first ? reader.earlier() : reader.missed();
}

export const addEntry = ({ id, entry }) => views.get(id)?.reader.add(entry);
export const settleMessage = (event) => views.get(event.id)?.reader.settled(event);

document.addEventListener("keydown", (event) => {
  if (event.key !== "F6") return;
  event.preventDefault();
  goOn(event.shiftKey, focusGraph);
});
