import { bestShape, layout } from "/layout.js";
import { createBox, updateBox } from "/box.js";

const MARGIN = 20;
const SMALLEST_FIT = 84;
const LARGEST_FIT = 300;
const REARRANGE_GAIN = 1.25;

const GRAPH = document.querySelector("#graph");
const WORLD = document.querySelector("#world");
const LINES = document.querySelector("#lines path");
const ALONE = document.querySelector("#alone");

const boxes = new Map();
const view = { side: 100, left: 0, top: 0, fitted: true };
let drawnSide = 100;
let settling = 0;
let shape = null;
let placed = { boxes: new Map(), width: 1, height: 1 };

function put(node, { x, y }) {
  node.style.setProperty("--x", x);
  node.style.setProperty("--y", y);
}

// While the wheel turns, the drawn picture is only stretched; the boxes are laid out for their new size once it rests.
function showView() {
  WORLD.style.transform = `translate(${Math.round(view.left)}px, ${Math.round(view.top)}px) scale(${view.side / drawnSide})`;
}

function settle() {
  clearTimeout(settling);
  drawnSide = view.side;
  WORLD.style.setProperty("--side", drawnSide);
  showView();
}

const room = () => ({ width: GRAPH.clientWidth - 2 * MARGIN, height: GRAPH.clientHeight - 2 * MARGIN });

const best = (sessions) => bestShape(sessions, room().width, room().height, SMALLEST_FIT);

function showAll() {
  const { width, height } = room();
  view.side = Math.max(SMALLEST_FIT, Math.min(LARGEST_FIT, width / placed.width, height / placed.height));
  view.left = Math.max(MARGIN, (GRAPH.clientWidth - placed.width * view.side) / 2);
  view.top = Math.max(MARGIN, (GRAPH.clientHeight - placed.height * view.side) / 2);
  view.fitted = true;
  settle();
}

function arrange(sessions) {
  placed = layout(sessions, shape);
  for (const [id, spot] of placed.boxes) put(boxes.get(id).node, spot);
  LINES.setAttribute("d", placed.lines.join(""));
  ALONE.hidden = !placed.alone;
  if (!placed.alone) return;
  put(ALONE, placed.alone);
  ALONE.style.setProperty("--w", placed.alone.width);
  ALONE.style.setProperty("--h", placed.alone.height);
}

export function fit(sessions) {
  shape = best(sessions).shape;
  arrange(sessions);
  showAll();
}

// Shows exactly these sessions. The arrangement stays unless another one would show them clearly larger.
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
    boxes.set(id, box);
    WORLD.append(box.node);
  }
  const names = new Map(sessions.map((session) => [session.id, session.name]));
  for (const session of sessions) updateBox(boxes.get(session.id), session, names.get(session.manager) ?? "");
  if (!WORLD.querySelector('.box[tabindex="0"]')) WORLD.querySelector(".box")?.setAttribute("tabindex", "0");
  if (!shape) return fit(sessions);
  arrange(sessions);
  if (!view.fitted) return;
  showAll();
  if (best(sessions).size > view.side * REARRANGE_GAIN) fit(sessions);
}

export const showSession = (session, managerName) => updateBox(boxes.get(session.id), session, managerName);

export function markFound(found) {
  for (const [id, { node }] of boxes) node.classList.toggle("other", !found(id));
}

new ResizeObserver(() => view.fitted && shape && showAll()).observe(GRAPH);
