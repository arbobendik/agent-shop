import { allSelected, select, touched } from "/selection.js";

const EDGE = 36;
const FASTEST = 1.1; // pixels in a millisecond

const DRAWN = document.querySelector("#drawn");

// He draws a box: every agent it touches is selected while he draws, besides those that were before. It begins at a place among the
// boxes, not of the window, so that the graph can move along at the window's edge. `graph` gives and moves what is seen.
let drawing = null;

const inside = (at, size) => Math.min(size, Math.max(0, at));
// How far into the edge the pointer is, from -1 at one end to 1 at the other; beyond it counts as at the end.
const push = (at, size) => Math.min(1, Math.max(0, (at - size + EDGE) / EDGE)) - Math.min(1, Math.max(0, (EDGE - at) / EDGE));

function step(now) {
  if (!drawing) return;
  const { graph, corner, before, x, y } = drawing;
  const { width, height } = graph.size();
  const far = FASTEST * (now - drawing.at);
  drawing.at = now;
  graph.moveBy(-push(x, width) * far, -push(y, height) * far);
  const [from, to] = [graph.toWindow(corner), { x: inside(x, width), y: inside(y, height) }];
  DRAWN.hidden = false;
  DRAWN.style.left = `${Math.min(from.x, to.x)}px`;
  DRAWN.style.top = `${Math.min(from.y, to.y)}px`;
  DRAWN.style.width = `${Math.abs(from.x - to.x)}px`;
  DRAWN.style.height = `${Math.abs(from.y - to.y)}px`;
  select([...before, ...touched(graph.boxes(), corner, graph.toBoxes(to))]);
}

function goOn(now) {
  step(now);
  if (drawing) requestAnimationFrame(goOn);
}

export function startDrawing(graph, from) {
  drawing = { graph, corner: graph.toBoxes(from), before: allSelected(), at: performance.now(), ...from };
  requestAnimationFrame(goOn);
}
export const drawTo = (at) => drawing && Object.assign(drawing, at);

export function endDrawing() {
  step(performance.now());
  drawing = null;
  DRAWN.hidden = true;
}

// Escape while he draws: as it was before. Answers whether there was anything to give up.
export function giveUpDrawing() {
  if (!drawing) return false;
  const { before } = drawing;
  drawing = null;
  DRAWN.hidden = true;
  select(before);
  return true;
}
