import { element } from "/box.js";
import { compare } from "/compare.js";
import { openedView, placeLine, showPlace } from "/opened.js";
import { openTile, removeTile } from "/tiles.js";
import { textView } from "/whole-text.js";

const KEPT = 3;
// The files that the chats show beside themselves: {panel, told, tile, machine, show}. What one chat says concerns its own only, whatever
// id it names.
const files = new Set();
const find = (panel, id) => [...files].find((shown) => shown.panel === panel && shown.told.id === id);

const button = (label, act) => {
  const node = element("button", { type: "button", class: "squircle" }, label);
  node.addEventListener("click", act);
  return node;
};

// Only the changed places with a few lines around them.
function changesOf({ before, after }) {
  const lines = compare(before, after);
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - KEPT), index + KEPT + 1).some(([kind]) => kind !== "same"));
  return lines.flatMap(([kind, line], index) => [
    ...(near[index] && index > 0 && !near[index - 1] ? [element("span", { class: "gap" }, "…")] : []),
    ...(near[index] ? [element("span", { class: kind }, `${{ same: " ", out: "−", in: "+" }[kind]} ${line}`)] : []),
  ]);
}

// edit: null where no program of this desktop can open them.
const changesView = ({ files: all }, edit) => ({
  node: element("div", { class: "changes", tabindex: "0" }, ...all.map((file, index) =>
    element("section", {}, element("h3", {}, file.path), ...(edit ? [button("Open in VSCodium", () => edit(index))] : []), element("pre", {}, ...changesOf(file))))),
});

const VIEWS = { text: textView, changes: changesView, file: openedView };

// The files that the service looks after: it tells what each one is, now and whenever it changes.
const followed = () => [...files].filter(({ told }) => told.kind === "file");
// One of another machine is asked for as SESSION:/path, which he needn't see.
const plainPath = (path) => path.replace(/^[0-9a-f-]{36}:(?=[/~])/, "");
// Beside its name stands on which machine it lies, if not on this one.
const showAbout = ({ tile, machine }, path) => (tile.about.textContent = tile.about.title = [machine, plainPath(path)].filter(Boolean).join(" · "));
export const pathsShown = () => [...new Set(followed().map(({ told }) => told.path))];

export function fileTold(event) {
  for (const shown of followed()) if (shown.told.path === event.path) {
    shown.heard = event;
    if (event.real) showAbout(shown, event.real);
    shown.view.show({ ...event, path: plainPath(event.path) });
  }
}

// A path he clicked in the simpler view of a chat. `owner`: with whom the tile goes; `closed` is called when he closes it.
export function openPath(owner, path, line, beside, closed, machine) {
  const known = followed().find(({ told }) => told.path === path);
  if (known) return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  showFile(owner, { kind: "file", id: `path ${path}`, path, line, title: path.split("/").at(-1) }, beside, closed, machine);
}

// A file or a set of changes beside the chat that wants to show it. `answer` tells the chat's process what he does. `machine`: where the
// chat runs, if not here; then nothing is opened in a program of this desktop.
export function showFile(panel, tile, beside, answer, machine = null) {
  const known = find(panel, tile.id);
  if (known && answer) known.answer = answer;
  if (known && tile.kind === "close") return forget(known);
  if (known && tile.kind === "select") return known.view.select(tile.selection);
  if (known && tile.kind === "change") return known.show({ ...known.told, text: tile.text });
  if (known && tile.kind === "file") return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  // It stands here already.
  if (known && tile.kind === known.told.kind && tile.text === known.told.text && !tile.selection) return;
  if (!VIEWS[tile.kind]) return;
  const { path = "", title = path, id } = tile;
  const shown = known ?? { panel, machine, tile: openTile({ name: title, beside, focus: () => (shown.view.focus ? shown.view.focus() : shown.view.node.focus()), close: () => close(shown) }) };
  shown.answer = answer;
  shown.show = (told) => {
    shown.told = told;
    let line = 1;
    const edit = machine ? null : (index) => shown.answer({ id, action: "edit", value: index });
    shown.view = VIEWS[told.kind](told, edit, button);
    const { select } = shown.view;
    if (select) shown.view.select = (selection) => {
      line = selection.start.line + 1;
      select(selection);
    };
    const place = placeLine();
    if (told.scheme === "file") showPlace(place, { ...told, path: plainPath(told.path) });
    const below = [...(shown.view.below ?? []), ...(told.scheme === "file" ? [place, ...(edit ? [button("Open in VSCodium", () => edit(line))] : [])] : [])];
    shown.tile.body.replaceChildren(shown.view.node, ...(below.length ? [element("footer", {}, ...below)] : []));
  };
  const same = followed().find(({ told }) => told.path === path);
  shown.show(tile);
  files.add(shown);
  showAbout(shown, tile.real ?? path);
  if (tile.selection) shown.view.select(tile.selection);
  // Opened from both views of a chat, or from two chats: the service tells of each file only once.
  if (tile.kind === "file" && same?.heard) fileTold(same.heard);
}

function forget(shown) {
  removeTile(shown.tile);
  files.delete(shown);
}

function close(shown) {
  forget(shown);
  shown.answer({ id: shown.told.id, action: "close" });
}

// The chat goes on in another panel, and its files with it.
export function moveFiles(from, to) {
  for (const shown of files) if (shown.panel === from) shown.panel = to;
}
// The chat closes: its files go with it on this page.
export function forgetFiles(panel) {
  for (const shown of files) if (shown.panel === panel) forget(shown);
}
