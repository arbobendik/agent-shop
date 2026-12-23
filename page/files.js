import { element } from "/box.js";
import { compare } from "/compare.js";
import { openedView, placeLine, showPlace } from "/opened.js";
import { openTile, removeTile } from "/tiles.js";
import { textView } from "/whole-text.js";

const KEPT = 3;
// The files that a chat shows beside itself, by their id: {tile, panel, show}.
const files = new Map();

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

const changesView = ({ files: all }, edit) => ({
  node: element("div", { class: "changes", tabindex: "0" }, ...all.map((file, index) =>
    element("section", {}, element("h3", {}, file.path), button("Open in VSCodium", () => edit(index)), element("pre", {}, ...changesOf(file))))),
});

const VIEWS = { text: textView, changes: changesView, file: openedView };

// The files that the service looks after: it tells what each one is, now and whenever it changes.
const followed = () => [...files.values()].filter(({ told }) => told.kind === "file");
export const pathsShown = () => [...new Set(followed().map(({ told }) => told.path))];

export function fileTold(event) {
  for (const shown of followed()) if (shown.told.path === event.path) {
    shown.heard = event;
    if (event.real) shown.tile.about.textContent = shown.tile.about.title = event.real;
    shown.view.show(event);
  }
}

// A path he clicked in the simpler view of a chat. `owner`: with whom the tile goes; `closed` is called when he closes it.
export function openPath(owner, path, line, beside, closed) {
  const known = followed().find(({ told }) => told.path === path);
  if (known) return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  showFile(owner, { kind: "file", id: `path ${path}`, path, line, title: path.split("/").at(-1) }, beside, closed);
}

// A file or a set of changes beside the chat that wants to show it. `answer` tells the chat's process what he does.
export function showFile(panel, tile, beside, answer) {
  const known = files.get(tile.id);
  if (known && answer) known.answer = answer;
  if (known && tile.kind === "close") return forget(tile.id);
  if (known && tile.kind === "select") return known.view.select(tile.selection);
  if (known && tile.kind === "change") return known.show({ ...known.told, text: tile.text });
  if (known && tile.kind === "file") return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  // It stands here already.
  if (known && tile.kind === known.told.kind && tile.text === known.told.text && !tile.selection) return;
  if (!VIEWS[tile.kind]) return;
  const { path = "", title = path, id } = tile;
  const shown = known ?? { panel, tile: openTile({ name: title, beside, focus: () => (shown.view.focus ? shown.view.focus() : shown.view.node.focus()), close: () => close(id) }) };
  shown.answer = answer;
  shown.show = (told) => {
    shown.told = told;
    let line = 1;
    shown.view = VIEWS[told.kind](told, (index) => shown.answer({ id, action: "edit", value: index }), button);
    const { select } = shown.view;
    if (select) shown.view.select = (selection) => {
      line = selection.start.line + 1;
      select(selection);
    };
    const place = placeLine();
    if (told.scheme === "file") showPlace(place, told);
    const below = [...(shown.view.below ?? []), ...(told.scheme === "file" ? [place, button("Open in VSCodium", () => shown.answer({ id, action: "edit", value: line }))] : [])];
    shown.tile.body.replaceChildren(shown.view.node, ...(below.length ? [element("footer", {}, ...below)] : []));
  };
  const same = followed().find(({ told }) => told.path === path);
  files.set(id, shown);
  shown.tile.about.textContent = shown.tile.about.title = tile.real ?? path;
  shown.show(tile);
  if (tile.selection) shown.view.select(tile.selection);
  // Opened from both views of a chat, or from two chats: the service tells of each file only once.
  if (tile.kind === "file" && same?.heard) fileTold(same.heard);
}

function forget(id) {
  removeTile(files.get(id).tile);
  files.delete(id);
}

function close(id) {
  const { answer } = files.get(id);
  forget(id);
  answer({ id, action: "close" });
}

// The chat goes on in another panel, and its files with it.
export function moveFiles(from, to) {
  for (const shown of files.values()) if (shown.panel === from) shown.panel = to;
}
// The chat closes: its files go with it on this page.
export function forgetFiles(panel) {
  for (const [id, shown] of files) if (shown.panel === panel) forget(id);
}
