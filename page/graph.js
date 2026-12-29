import { bestShape, extend, layout, linesOf } from "/layout.js";
import { createActions } from "/actions.js";
import { dropPress, keepAim } from "/aim.js";
import { createBox, updateBox } from "/box.js";
import { drawTo, endDrawing, startDrawing } from "/draw.js";
import { isSelected, select, selectMore, toggle } from "/selection.js";

const MARGIN = 20;
const LARGEST = 480;
const READABLE = 130;
const LARGEST_FIT = 300;
const ZOOM_STEP = 1.25;
const WHEEL_SPEED = 0.0015;
const REARRANGE_GAIN = 1.25;
const DRAG_START = 4;
const RIGHT = 2;
// The bit of each mouse button among those that are held.
const HELD = { 0: 1, [RIGHT]: 2 };
const PAGE_PART = 0.8;
const BEYOND_PLACES = 40;
const BEYOND_EDGE = 8;
const SETTLE_MS = 150;
const BAR_GAP = 12;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const FIT = document.querySelector("#fit");
const GRAPH = document.querySelector("#graph");
const WORLD = document.querySelector("#world");
const LINES = document.querySelectorAll("#lines path");
const ALONE = document.querySelector("#alone");
const BAR = document.querySelector("#bar");

const boxes = new Map();
// smallest: the size below which boxes rather go on beyond the window; none when he wants to see everything.
const view = { side: 100, left: 0, top: 0, fitted: true, smallest: READABLE };
let drawnSide = 100;
let settling = 0;
let shape = null;
let current = [];
let placed = { boxes: new Map(), width: 1, height: 1 };

function put(node, { x, y }) {
  node.style.setProperty("--x", x);
  node.style.setProperty("--y", y);
}

// While the wheel turns, the drawn picture is only stretched; the boxes are laid out for their new size once it rests.
function showView() {
  WORLD.style.transform = `translate(round(${view.left}px, var(--dot)), round(${view.top}px, var(--dot))) scale(${view.side / drawnSide})`;
  showBeyond();
}

// How many boxes lie beyond each edge; a click goes there.
const BEYOND = {
  left: { is: ({ x }) => view.left + (x + 0.5) * view.side < 0, go: [1, 0] },
  right: { is: ({ x }) => view.left + (x + 0.5) * view.side > GRAPH.clientWidth, go: [-1, 0] },
  top: { is: ({ y }) => view.top + (y + 0.5) * view.side < 0, go: [0, 1] },
  // With the bar for those selected a box counts as soon as the bar covers anything of it.
  bottom: { is: ({ y }) => view.top + (y + (BAR.hidden ? 0.5 : 1)) * view.side > GRAPH.clientHeight - barHeight(), go: [0, -1] },
};

function showBeyond() {
  const spots = [...placed.boxes.values()];
  for (const [edge, { is }] of Object.entries(BEYOND)) {
    const button = document.querySelector(`#beyond-${edge}`);
    const count = spots.filter(is).length;
    button.hidden = !count;
    button.textContent = `${count} more`;
  }
}

// Each of these buttons stands where it covers least of the boxes, as near to the middle of its edge as that allows.
function placeBeyond() {
  const { clientWidth, clientHeight } = GRAPH;
  const spots = [...placed.boxes.values()].map(({ x, y }) => ({ x: view.left + x * view.side, y: view.top + y * view.side }));
  for (const edge of Object.keys(BEYOND)) {
    const { style, offsetWidth, offsetHeight } = document.querySelector(`#beyond-${edge}`);
    const across = edge === "top" || edge === "bottom";
    const room = (across ? clientWidth - offsetWidth : clientHeight - offsetHeight) - 2 * BEYOND_EDGE;
    const covers = (at) => {
      const x = across ? at : edge === "left" ? BEYOND_EDGE : clientWidth - offsetWidth - BEYOND_EDGE;
      const y = !across ? at : edge === "top" ? BEYOND_EDGE : clientHeight - offsetHeight - BEYOND_EDGE - barHeight();
      const shared = (start, size, other) => Math.max(0, Math.min(start + size, other + view.side) - Math.max(start, other));
      return spots.reduce((sum, spot) => sum + shared(x, offsetWidth, spot.x) * shared(y, offsetHeight, spot.y), 0) + Math.abs(at - BEYOND_EDGE - room / 2) / room;
    };
    const places = Array.from({ length: BEYOND_PLACES + 1 }, (_, index) => BEYOND_EDGE + (index / BEYOND_PLACES) * room);
    const best = places.reduce((least, at) => (covers(at) < covers(least) ? at : least));
    style.setProperty(across ? "left" : "top", `${Math.round(best)}px`);
  }
}

// After a movement, not during it: then the buttons would jump about.
function showAtRest() {
  showView();
  placeBeyond();
}

function settle() {
  clearTimeout(settling);
  drawnSide = view.side;
  WORLD.style.setProperty("--side", drawnSide);
  showAtRest();
}

// The bar for those selected lies over the graph's lower end.
new ResizeObserver(() => {
  GRAPH.style.setProperty("--bar", `${barHeight()}px`);
  showAtRest();
}).observe(BAR);
const barHeight = () => (BAR.hidden ? 0 : BAR.offsetHeight + BAR_GAP);

const room = () => ({ width: GRAPH.clientWidth - 2 * MARGIN, height: GRAPH.clientHeight - 2 * MARGIN });

const best = (sessions) => bestShape(sessions, room().width, room().height, view.smallest);

function showAll() {
  const { width, height } = room();
  view.side = Math.max(view.smallest, Math.min(LARGEST_FIT, width / placed.width, height / placed.height));
  view.left = Math.max(MARGIN, (GRAPH.clientWidth - placed.width * view.side) / 2);
  view.top = Math.max(MARGIN, (GRAPH.clientHeight - placed.height * view.side) / 2);
  view.fitted = true;
  settle();
}

// Everything moves at once, boxes and lines together.
function showPlaces() {
  for (const [id, spot] of placed.boxes) put(boxes.get(id).node, spot);
  const lines = linesOf(placed);
  for (const path of LINES) path.setAttribute("d", lines);
  ALONE.hidden = !placed.area;
  if (!placed.area) return;
  put(ALONE, placed.area);
  ALONE.style.setProperty("--w", placed.area.width);
  ALONE.style.setProperty("--h", placed.area.height);
}

export function fit(sessions, everything = !view.smallest) {
  view.smallest = everything ? 0 : READABLE;
  FIT.setAttribute("aria-pressed", String(everything));
  shape = best(sessions).shape;
  placed = layout(sessions, shape);
  showPlaces();
  showAll();
}

// Another size of the window: the arrangement stays unless a different one would suit it clearly better.
function refit() {
  showAll();
  const { width, height } = room();
  if (best(current).fits > Math.min(width / placed.width, height / placed.height) * REARRANGE_GAIN) fit(current);
}

// Shows exactly these sessions.
export function showSessions(sessions) {
  const ids = new Set(sessions.map((session) => session.id));
  for (const [id, { node }] of [...boxes].filter(([id]) => !ids.has(id))) {
    boxes.delete(id);
    node.remove();
  }
  for (const { id } of sessions) {
    if (boxes.has(id)) continue;
    const box = createBox();
    box.node.dataset.id = id;
    box.actions = createActions();
    box.node.append(box.actions.node);
    boxes.set(id, box);
    WORLD.append(box.node);
  }
  const names = new Map(sessions.map((session) => [session.id, session.name]));
  for (const session of sessions) showSession(session, names.get(session.manager) ?? "");
  if (!WORLD.querySelector('.open[tabindex="0"]')) WORLD.querySelector(".open")?.setAttribute("tabindex", "0");
  current = sessions;
  // Who comes or goes moves nobody else, and the view stays as it is.
  const next = shape && extend(placed, sessions);
  if (!next) return fit(sessions);
  placed = next;
  showPlaces();
  showAtRest();
}

let actionsOn = false;
export const switchActions = (on) => (actionsOn = on);
// The same as its button for these words, for several at once; answers what the service said.
export const tellFrom = (id, kind, key) => boxes.get(id)?.actions.tell(kind, key) ?? { error: "It isn't shown any more." };
export const settleAction = (event) => boxes.get(event.id)?.actions.settled(event);

export function showSession(session, managerName) {
  const box = boxes.get(session.id);
  updateBox(box, session, managerName);
  box.actions.update(session, actionsOn, managerName);
}

export function markFound(found) {
  for (const [id, { node }] of boxes) node.classList.toggle("other", !found(id));
}

function zoomTo(wanted, x, y) {
  const { width, height } = room();
  const smallest = Math.min(READABLE, width / placed.width, height / placed.height);
  const side = Math.min(LARGEST, Math.max(smallest, wanted));
  view.left = x - ((x - view.left) * side) / view.side;
  view.top = y - ((y - view.top) * side) / view.side;
  view.side = side;
  view.fitted = false;
}

export function zoomStep(steps) {
  zoomTo(view.side * ZOOM_STEP ** steps, GRAPH.clientWidth / 2, GRAPH.clientHeight / 2);
  settle();
}

function bringIntoView({ x, y }) {
  const shift = (start, size) => Math.max(0, MARGIN - start) + Math.min(0, size - MARGIN - start - view.side);
  const across = shift(view.left + x * view.side, GRAPH.clientWidth);
  const down = shift(view.top + y * view.side, GRAPH.clientHeight - barHeight());
  if (!across && !down) return;
  view.left += across;
  view.top += down;
  view.fitted = false;
  showAtRest();
}

// Moves the graph, but no farther than to its last boxes, and these above the bar.
function moveBy(right, down) {
  const along = (by, start, size, whole) => (by > 0 ? Math.min(by, Math.max(0, MARGIN - start)) : Math.max(by, Math.min(0, size - MARGIN - start - whole)));
  const across = along(right, view.left, GRAPH.clientWidth, placed.width * view.side);
  const up = along(down, view.top, GRAPH.clientHeight - barHeight(), placed.height * view.side);
  if (!across && !up) return;
  view.left += across;
  view.top += up;
  view.fitted = false;
  showView();
}

export const focusBox = (id) => boxes.get(id).open.focus({ preventScroll: true });
export function showBox(id) {
  focusBox(id);
  bringIntoView(placed.boxes.get(id));
}
export const focusGraph = () => WORLD.querySelector('.open[tabindex="0"]')?.focus({ preventScroll: true });
export const onOpen = (open, openPicture) => WORLD.addEventListener("click", ({ target, shiftKey, ctrlKey, metaKey }) => {
  const id = target.closest(".box")?.dataset.id;
  if (!id || target.closest(".actions")) return;
  if (shiftKey) return selectMore([id]);
  if (ctrlKey || metaKey || drawsAlways) return toggle(id);
  (target.closest(".has-picture .background") ? openPicture : open)(id);
});

// Whether dragging draws a box and a click selects, without a key.
let drawsAlways = false;
export function switchDrawing(on) {
  drawsAlways = on;
  GRAPH.classList.toggle("selects", on);
}

export function markSelected() {
  for (const [id, { node, open }] of boxes) {
    node.classList.toggle("is-selected", isSelected(id));
    open.setAttribute("aria-description", isSelected(id) ? "Selected" : "");
  }
}

// The menu of a box: the right mouse button, the menu key or Shift+F10. With the keyboard it opens at the box; with the mouse when the
// button is released, because until then it can still become the drawing of a box.
let openMenu = () => {};
export function onMenu(open) {
  openMenu = open;
  WORLD.addEventListener("contextmenu", (event) => {
    const box = event.target.closest(".box");
    if (!box || event.button === RIGHT) return;
    event.preventDefault();
    const { left, top, width, height } = box.getBoundingClientRect();
    open(box.dataset.id, left + width / 2, top + height / 2);
  });
}

// The browser's own menu comes when the right button is pressed on Linux, elsewhere when it is released, wherever the pointer is then.
// What was begun on the graph never ends with it.
const isOnGraph = (target) => GRAPH.contains(target) && !BAR.contains(target);
let begunHere = false;
addEventListener("pointerdown", ({ target }) => (begunHere = isOnGraph(target)), { capture: true });
addEventListener("contextmenu", (event) => event.button === RIGHT && (begunHere || isOnGraph(event.target)) && event.preventDefault(), { capture: true });

export function markOpen(ids) {
  for (const [id, { node }] of boxes) node.classList.toggle("is-open", ids.has(id));
}

function neighbour(id, [right, down]) {
  const from = placed.boxes.get(id);
  let best = { distance: Infinity };
  for (const [other, { x, y }] of placed.boxes) {
    const along = (x - from.x) * right + (y - from.y) * down;
    const aside = Math.abs((x - from.x) * down) + Math.abs((y - from.y) * right);
    const distance = along + 3 * aside;
    if (along > 0.5 && distance < best.distance) best = { distance, id: other };
  }
  return best.id;
}

for (const [edge, { go: [right, down] }] of Object.entries(BEYOND)) {
  document.querySelector(`#beyond-${edge}`).addEventListener("click", () => {
    moveBy(right * GRAPH.clientWidth * PAGE_PART, down * GRAPH.clientHeight * PAGE_PART);
    placeBeyond();
  });
}

WORLD.addEventListener("focusin", ({ target }) => {
  const { node, open, actions } = boxes.get(target.closest(".box").dataset.id);
  for (const other of WORLD.querySelectorAll('.box [tabindex="0"]')) other.setAttribute("tabindex", "-1");
  for (const button of [open, ...actions.node.querySelectorAll("button")]) button.setAttribute("tabindex", "0");
  if (target.matches(":focus-visible")) bringIntoView(placed.boxes.get(node.dataset.id));
});

GRAPH.addEventListener("keydown", (event) => {
  const id = event.target.closest(".box")?.dataset.id;
  if (event.ctrlKey || event.altKey || event.metaKey || !id) return;
  if (event.key === " " && event.target.matches(".open")) {
    event.preventDefault();
    if (!event.repeat) toggle(id);
  }
  if (event.key === "+" || event.key === "-") {
    zoomStep(event.key === "+" ? 1 : -1);
    bringIntoView(placed.boxes.get(id));
  }
  if (!ARROWS[event.key]) return;
  event.preventDefault();
  const next = neighbour(id, ARROWS[event.key]);
  if (!next) return;
  if (event.shiftKey) selectMore([id, next]);
  focusBox(next);
});

GRAPH.addEventListener("wheel", (event) => {
  event.preventDefault();
  const { left, top } = GRAPH.getBoundingClientRect();
  const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
  zoomTo(view.side * Math.exp(-pixels * WHEEL_SPEED), event.clientX - left, event.clientY - top);
  showView();
  clearTimeout(settling);
  settling = setTimeout(settle, SETTLE_MS);
}, { passive: false });

// What drawing a box needs to know of the graph.
const FOR_DRAWING = {
  size: () => ({ width: GRAPH.clientWidth, height: GRAPH.clientHeight }),
  boxes: () => placed.boxes,
  toBoxes: ({ x, y }) => ({ x: (x - view.left) / view.side, y: (y - view.top) / view.side }),
  toWindow: ({ x, y }) => ({ x: view.left + x * view.side, y: view.top + y * view.side }),
  moveBy,
};

GRAPH.addEventListener("pointerdown", (event) => {
  if (!(event.button in HELD)) return;
  const isRight = event.button === RIGHT;
  const draws = isRight || drawsAlways || event.shiftKey;
  const start = { x: event.clientX - view.left, y: event.clientY - view.top };
  const inGraph = ({ clientX, clientY }) => {
    const { left, top } = GRAPH.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  const stop = new AbortController();
  // From the start: also a quick drag into a chat stays the graph's.
  if (isRight) GRAPH.setPointerCapture(event.pointerId);
  let moves = false;
  let isAlone = true;
  // While one button is held, the others come and go as movements, too.
  const move = (now) => {
    const { clientX, clientY, pointerId, button, buttons } = now;
    if (button !== -1) {
      isAlone = false;
      dropPress();
    }
    // Released beside another one, or where the page didn't hear of it.
    if (!(buttons & HELD[event.button])) return end(now);
    if (!moves) {
      if (Math.hypot(clientX - event.clientX, clientY - event.clientY) < DRAG_START) return;
      moves = true;
      GRAPH.setPointerCapture(pointerId);
      if (draws) startDrawing(FOR_DRAWING, inGraph(event));
      else GRAPH.classList.add("moving");
    }
    if (draws) return drawTo(inGraph({ clientX, clientY }));
    view.fitted = false;
    view.left = clientX - start.x;
    view.top = clientY - start.y;
    showView();
  };
  const end = ({ type }) => {
    stop.abort();
    GRAPH.classList.remove("moving");
    if (moves && draws) endDrawing();
    placeBeyond();
    if (moves || !isAlone || type !== "pointerup") return;
    const box = event.target.closest(".box");
    // A click on empty ground: none.
    if (!isRight && !event.target.closest(".box, button")) select([]);
    // The menu of the box that was pressed, there, if the page hasn't put something else in its place meanwhile.
    const { clientX: x, clientY: y } = event;
    if (isRight && box && box === document.elementFromPoint(x, y)?.closest(".box")) openMenu(box.dataset.id, x, y);
  };
  GRAPH.addEventListener("pointermove", move, stop);
  GRAPH.addEventListener("pointerup", end, stop);
  GRAPH.addEventListener("pointercancel", end, stop);
});

new ResizeObserver(() => view.fitted && shape && keepAim(refit)).observe(GRAPH);
