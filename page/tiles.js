import { element, icon } from "/box.js";

const GAP = 8;
// The graph keeps this much beside the chats.
const GRAPH_LEAST = 340;
// Below these a chat is no longer usable: then a new row begins, and at last the rows scroll.
const LEAST_WIDTH = 266;
const LEAST_HEIGHT = 336;
// A chat on its own takes this share of the window, within these limits.
const SHARE = 0.27;
const COMFORTABLE = [460, 640];
const KEY_STEP = 40;
const WIDTH_KEY = "chats-width";

const MAIN = document.querySelector("main");
const TILES = document.querySelector("#tiles");
const BORDER = document.querySelector("#border");

const order = [];
// The width he gave the chats with the border; 0 while they take what they need.
let own = Number(localStorage.getItem(WIDTH_KEY));

const most = () => Math.max(LEAST_WIDTH + GAP, MAIN.clientWidth - BORDER.offsetWidth - GRAPH_LEAST);
const limited = (wanted) => Math.min(most(), Math.max(LEAST_WIDTH + GAP, wanted));

// Side by side first: every further chat takes its width from the graph, then from the others. A new row begins only when
// no further one fits beside them. The last row fills its whole width.
function arrange() {
  const count = order.length;
  TILES.hidden = BORDER.hidden = !count;
  if (!count) return;
  const comfortable = Math.min(COMFORTABLE[1], Math.max(COMFORTABLE[0], innerWidth * SHARE));
  const width = limited(own || count * (comfortable + GAP));
  TILES.style.width = `${width}px`;
  BORDER.setAttribute("aria-valuenow", Math.round((100 * width) / MAIN.clientWidth));
  const columns = Math.min(count, Math.floor(width / (LEAST_WIDTH + GAP)));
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
  const mark = element("span", { class: "mark", hidden: "" });
  const symbols = element("span", { class: "symbols" });
  const about = element("p", { class: "about" });
  const facts = element("ul", { class: "facts" });
  const cross = element("button", { class: "close sign squircle", "aria-label": `Close ${name}`, title: "Close" }, icon("close"));
  const body = element("div", { class: "body" });
  const node = element("section", { class: "tile squircle", "aria-label": name }, element("header", {}, mark, symbols, title, about, facts, cross), body);
  const tile = { node, mark, title, symbols, about, facts, cross, body, focus };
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

// On which machine it lies, if not on this one. It always stands there, apart from the name, which that machine chooses.
export function markTile({ mark }, machine) {
  mark.hidden = !machine;
  mark.textContent = mark.title = machine ?? "";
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
  own = wanted && limited(wanted);
  if (own) localStorage.setItem(WIDTH_KEY, own);
  else localStorage.removeItem(WIDTH_KEY);
  arrange();
}

BORDER.addEventListener("keydown", ({ key }) => {
  const step = { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP }[key];
  if (step) setWidth(TILES.offsetWidth + step);
  if (key === "Home") setWidth(0);
});
BORDER.addEventListener("dblclick", () => setWidth(0));
// A click without a movement gives no width.
let from = 0;
BORDER.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  from = event.clientX;
  BORDER.setPointerCapture(event.pointerId);
});
BORDER.addEventListener("pointermove", ({ clientX, pointerId }) => {
  if (BORDER.hasPointerCapture(pointerId) && (own || clientX !== from)) setWidth(MAIN.clientWidth - clientX - BORDER.offsetWidth / 2);
});
new ResizeObserver(arrange).observe(MAIN);
