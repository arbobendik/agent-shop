import { element, icon } from "/box.js";

const BEST_SIDE = 460;
const NARROWEST = 340;
// Below these a tile would lose its name or its conversation; then the tiles scroll instead.
const LEAST_WIDTH = 300;
const LEAST_HEIGHT = 340;
const KEY_STEP = 40;
const WIDTH_KEY = "tiles-width";

const MAIN = document.querySelector("main");
const TILES = document.querySelector("#tiles");
const BORDER = document.querySelector("#border");

const order = [];
let width = Number(localStorage.getItem(WIDTH_KEY)) || Math.round(innerWidth * 0.4);

// Equal tiles, as close to a comfortable square as the space allows; the last row fills its whole width.
function arrange() {
  const count = order.length;
  TILES.hidden = BORDER.hidden = !count;
  if (!count) return;
  const widest = Math.max(NARROWEST, MAIN.clientWidth - NARROWEST);
  const shownWidth = Math.min(widest, Math.max(NARROWEST, width));
  TILES.style.width = `${shownWidth}px`;
  BORDER.setAttribute("aria-valuenow", Math.round((100 * shownWidth) / MAIN.clientWidth));
  const size = (columns) => Math.min(shownWidth / columns, MAIN.clientHeight / Math.ceil(count / columns), BEST_SIDE);
  const possible = order.map((_, index) => index + 1).filter((columns) => columns === 1 || shownWidth / columns >= LEAST_WIDTH);
  const columns = possible.reduce((best, next) => (size(next) > size(best) ? next : best));
  const last = count % columns || columns;
  TILES.style.gridTemplateColumns = `repeat(${columns * last}, minmax(0, 1fr))`;
  TILES.style.gridAutoRows = `minmax(${LEAST_HEIGHT}px, 1fr)`;
  order.forEach(({ node }, index) => {
    node.style.order = index;
    node.style.gridColumn = `span ${index < count - last ? last : columns}`;
  });
}

// The order is one of the screen: a frame that is moved in the document would load anew.
export const tilesInOrder = () => [...order];

export function openTile({ name, beside, focus, close }) {
  const title = element("h2", {}, name);
  const symbols = element("span", { class: "symbols" });
  const about = element("p", { class: "about" });
  const facts = element("ul", { class: "facts" });
  const cross = element("button", { class: "close squircle", "aria-label": `Close ${name}`, title: "Close" }, icon("close"));
  const body = element("div", { class: "body" });
  const node = element("section", { class: "tile squircle", "aria-label": name }, element("header", {}, symbols, title, about, facts, cross), body);
  const tile = { node, title, symbols, about, facts, cross, body, focus };
  cross.addEventListener("click", () => {
    const next = order[order.indexOf(tile) + 1] ?? order[order.indexOf(tile) - 1];
    close();
    next?.focus();
  });
  order.splice(beside ? order.indexOf(beside) + 1 : order.length, 0, tile);
  TILES.append(node);
  arrange();
  return tile;
}

export function removeTile(tile) {
  order.splice(order.indexOf(tile), 1);
  tile.node.remove();
  arrange();
}

// F6 and Shift+F6 go round: the graph, then every tile. `from` is the tile whose frame had the key.
export function goOn(backwards, focusGraph, from = order.find(({ node }) => node.contains(document.activeElement))) {
  const stops = [{ focus: focusGraph }, ...order];
  const here = order.indexOf(from) + 1;
  stops.at((here + (backwards ? -1 : 1)) % stops.length).focus();
}

function setWidth(wanted) {
  width = Math.min(MAIN.clientWidth - NARROWEST, Math.max(NARROWEST, wanted));
  localStorage.setItem(WIDTH_KEY, width);
  arrange();
}

BORDER.addEventListener("keydown", ({ key }) => {
  if (key === "ArrowLeft") setWidth(width + KEY_STEP);
  if (key === "ArrowRight") setWidth(width - KEY_STEP);
});
BORDER.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  BORDER.setPointerCapture(event.pointerId);
});
BORDER.addEventListener("pointermove", ({ clientX, pointerId }) => {
  if (BORDER.hasPointerCapture(pointerId)) setWidth(MAIN.clientWidth - clientX - BORDER.offsetWidth / 2);
});
new ResizeObserver(arrange).observe(MAIN);
