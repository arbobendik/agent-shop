import { element, FRAMES } from "/box.js";
import { compare } from "/compare.js";
import { pdfView } from "/pdf.js";
import { pictureView } from "/picture.js";
import { openTile, removeTile } from "/tiles.js";

const KEPT = 3;
// The files that a chat shows beside itself, by their id: {tile, panel, show}.
const files = new Map();

const button = (label, act) => {
  const node = element("button", { type: "button", class: "squircle" }, label);
  node.addEventListener("click", act);
  return node;
};
const numbers = (count) => element("pre", { class: "numbers", "aria-hidden": "true" }, Array.from({ length: count }, (_, index) => index + 1).join("\n"));

// Only the changed places with a few lines around them.
function changesOf({ before, after }) {
  const lines = compare(before, after);
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - KEPT), index + KEPT + 1).some(([kind]) => kind !== "same"));
  return lines.flatMap(([kind, line], index) => [
    ...(near[index] && index > 0 && !near[index - 1] ? [element("span", { class: "gap" }, "…")] : []),
    ...(near[index] ? [element("span", { class: kind }, `${{ same: " ", out: "−", in: "+" }[kind]} ${line}`)] : []),
  ]);
}

// Shows a whole text; `selection` marks its lines and brings them into view.
function textView({ text }) {
  const lines = element("pre", {}, text);
  const node = element("div", { class: "file" }, numbers(text.split("\n").length), lines);
  function select({ start, end }) {
    const all = text.split("\n");
    const mark = element("mark", {}, all.slice(start.line, end.line + 1).join("\n"));
    const part = (from, to) => all.slice(from, to).map((line) => `${line}\n`).join("");
    lines.replaceChildren(part(0, start.line), mark, `\n${part(end.line + 1)}`);
    mark.scrollIntoView({ block: "center" });
  }
  return { node, select };
}

const changesView = ({ files: all }, edit) => ({
  node: element("div", { class: "changes" }, ...all.map((file, index) =>
    element("section", {}, element("h3", {}, file.path), button("Open in VSCodium", () => edit(index)), element("pre", {}, ...changesOf(file))))),
});

const VIEWS = { text: textView, changes: changesView, file: ({ title, path }) => (/\.pdf$/i.test(path) ? pdfView(title, button) : pictureView(title)) };

// The files that the service looks after: it tells what each one is, now and whenever it changes.
const followed = () => [...files.values()].filter(({ told }) => told.kind === "file");
export const pathsShown = () => followed().map(({ told }) => told.path);

export function fileTold(event) {
  const shown = followed().find(({ told }) => told.path === event.path);
  if (!shown) return;
  if (event.real) shown.tile.about.textContent = shown.tile.about.title = event.real;
  shown.view.show({ ...event, url: `${FRAMES}/file/${event.id}?${event.version}` });
}

// A file or a set of changes beside the chat that wants to show it. `answer` tells the chat's process what he does.
export function showFile(panel, tile, beside, answer) {
  const known = files.get(tile.id);
  if (known && tile.kind === "close") return forget(tile.id);
  if (known && tile.kind === "select") return known.view.select(tile.selection);
  if (known && tile.kind === "change") return known.show({ ...known.told, text: tile.text });
  if (known && tile.kind === "file") return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  if (!VIEWS[tile.kind]) return;
  const { path = "", title = path, id } = tile;
  const shown = known ?? { panel, tile: openTile({ name: title, beside, focus: () => shown.tile.body.firstElementChild.focus(), close: () => close(id) }) };
  shown.answer = answer;
  shown.show = (told) => {
    shown.told = told;
    let line = 1;
    shown.view = VIEWS[told.kind](told, (index) => answer({ id, action: "edit", value: index }));
    const { select } = shown.view;
    if (select) shown.view.select = (selection) => {
      line = selection.start.line + 1;
      select(selection);
    };
    shown.view.node.setAttribute("tabindex", "0");
    const isOnDisk = told.kind === "file" || told.scheme === "file";
    const below = [...(shown.view.below ?? []), ...(isOnDisk ? [button("Open in VSCodium", () => answer({ id, action: "edit", value: line }))] : [])];
    shown.tile.body.replaceChildren(shown.view.node, ...(below.length ? [element("footer", {}, ...below)] : []));
  };
  files.set(id, shown);
  shown.tile.about.textContent = shown.tile.about.title = path;
  shown.show(tile);
  if (tile.selection) shown.view.select(tile.selection);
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

// The chat closes: its files go with it on this page.
export function forgetFiles(panel) {
  for (const [id, shown] of files) if (shown.panel === panel) forget(id);
}
