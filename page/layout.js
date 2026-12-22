// Places the sessions. An arrangement stands as long as it can: who comes takes a free cell or one at an edge where
// nothing lies, who goes leaves a free one, and nobody else moves. One unit is the side of a box; the graph multiplies by its zoom.
const GAP = 0.15;
const LEVEL_GAP = 0.3;
const GROUP_GAP = 0.34;
const AREA_HEAD = 0.24;
const AREA_PAD = 0.12;
const MOST_ROWS = 12;
const MOST_COLUMNS = 40;
const STEP = 1 + GAP;

// Managers of each other in a circle would have no top and never be shown: each of them stands for itself.
function inCircle(session, byId) {
  let above = byId.get(session.manager);
  for (let steps = 0; above && above !== session && steps < byId.size; steps++) above = byId.get(above.manager);
  return above === session;
}

function treesOf(sessions) {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const nodes = new Map(sessions.map((session) => [session.id, { id: session.id, children: [] }]));
  const roots = [];
  for (const session of sessions) {
    const siblings = (!inCircle(session, byId) && nodes.get(session.manager)?.children) || roots;
    siblings.push(nodes.get(session.id));
  }
  return { trees: roots.filter((node) => node.children.length), alone: roots.filter((node) => !node.children.length) };
}

// Where a session belongs: {parent, kind}. A "head" has people, one "in" a block or "alone" has none.
function homesOf({ trees, alone }) {
  const homes = new Map(alone.map(({ id }) => [id, { kind: "alone", parent: null }]));
  const walk = (node, parent) => {
    homes.set(node.id, { kind: node.children.length ? "head" : "in", parent });
    node.children.forEach((child) => walk(child, node.id));
  };
  trees.forEach((tree) => walk(tree, null));
  return homes;
}

// The cells of a block, or of the sessions without a manager: row by row downwards. Those beside the topmost box have
// their people below them, so they go on to the right instead.
function cell({ x, y, columns, rows }, index) {
  const beyond = rows ? index - rows * columns : -1;
  const column = beyond < 0 ? index % columns : columns + Math.floor(beyond / rows);
  const row = beyond < 0 ? Math.floor(index / columns) : beyond % rows;
  return { x: x + column * STEP, y: y + row * STEP };
}

const fill = (nodes, block, out) => nodes.forEach(({ id }, index) => out.boxes.set(id, cell(block, index)));

function placeTree(node, rows, x, y, out) {
  let left = x;
  let bottom = y + 1;
  const top = y + 1 + LEVEL_GAP;
  for (const child of node.children.filter(({ children }) => children.length)) {
    const placed = placeTree(child, rows, left, top, out);
    left += placed.width + GROUP_GAP;
    bottom = Math.max(bottom, placed.bottom);
  }
  const workers = node.children.filter(({ children }) => !children.length);
  if (workers.length) {
    const block = { x: left, y: top, columns: Math.ceil(workers.length / rows) };
    out.blocks.set(node.id, block);
    fill(workers, block, out);
    left += block.columns * STEP - GAP + GROUP_GAP;
    bottom = Math.max(bottom, top + Math.ceil(workers.length / block.columns) * STEP - GAP);
  }
  const width = Math.max(1, left - GROUP_GAP - x);
  out.boxes.set(node.id, { x: x + width / 2 - 0.5, y });
  return { width, bottom };
}

// `beside` says where the sessions without a manager stand: next to the "topmost" box, above its people, next to "all"
// that have one, or "nothing", then they stand below everything.
function place(groups, { rows, columns, beside }) {
  const { trees, alone } = groups;
  const out = { boxes: new Map(), blocks: new Map(), alone: null, homes: homesOf(groups) };
  const height = Math.ceil(alone.length / columns) * STEP - GAP;
  // Room for the heading of that area is always there, for the first one that comes later.
  const top = Math.max(AREA_HEAD, alone.length && beside === "topmost" ? AREA_HEAD + height + AREA_PAD - 1 - LEVEL_GAP / 2 : 0);
  let left = 0;
  let bottom = top;
  for (const tree of trees) {
    const placed = placeTree(tree, rows, left, top, out);
    left += placed.width + 2 * GROUP_GAP;
    bottom = Math.max(bottom, placed.bottom);
  }
  if (!alone.length) return measured(out);
  const next = trees.length && (beside === "all" ? left : out.boxes.get(trees.at(-1).id).x + 1 + 2 * GROUP_GAP);
  out.alone = beside !== "nothing" && trees.length
    ? { x: next, y: AREA_HEAD, columns, rows: Math.ceil(alone.length / columns) }
    : { x: AREA_PAD, y: (trees.length ? bottom + GROUP_GAP : 0) + AREA_HEAD, columns };
  fill(alone, out.alone, out);
  return measured(out);
}

const boxesAt = ({ boxes, homes }, kind) => [...boxes].filter(([id]) => (homes.get(id).kind === "alone") === (kind === "alone")).map(([, box]) => box);
const right = (boxes) => Math.max(0, ...boxes.map(({ x }) => x + 1));
const below = (boxes) => Math.max(0, ...boxes.map(({ y }) => y + 1));

function measured(out) {
  const alone = boxesAt(out, "alone");
  const { x, y } = out.alone ?? {};
  out.area = alone.length
    ? { x: x - AREA_PAD, y: y - AREA_HEAD, width: right(alone) - x + 2 * AREA_PAD, height: below(alone) - y + AREA_HEAD + AREA_PAD }
    : null;
  const boxes = [...out.boxes.values()];
  out.width = Math.max(1, right(boxes), out.area ? out.area.x + out.area.width : 0);
  out.height = Math.max(1, below(boxes), out.area ? out.area.y + out.area.height : 0);
  return out;
}

// The lines from every manager to its people, above every row and between two columns.
export function linesOf({ boxes, blocks, homes }) {
  const lines = [];
  for (const [id, { kind, parent }] of homes) {
    const box = boxes.get(id);
    const boss = boxes.get(parent);
    if (!boss) continue;
    const bar = boss.y + 1 + LEVEL_GAP - GAP / 2;
    const block = kind === "in" && blocks.get(parent);
    const trunk = block ? block.x + Math.floor(block.columns / 2) * STEP - GAP / 2 : box.x + 0.5;
    lines.push(`M${boss.x + 0.5} ${boss.y + 1}V${bar}H${trunk}V${box.y - GAP / 2}H${box.x + 0.5}V${box.y}`);
  }
  return lines.join("");
}

function freeCell(block, taken) {
  for (let index = 0; ; index++) {
    const spot = cell(block, index);
    if (!taken.some(({ x, y }) => Math.abs(x - spot.x) < GAP && Math.abs(y - spot.y) < GAP)) return spot;
  }
}

// The same arrangement for the sessions there are now, or null if it can't hold them: it is empty, or one has
// got its first people or has gone with them to another manager.
export function extend(before, sessions) {
  if (!before.boxes.size) return null;
  const homes = homesOf(treesOf(sessions));
  const out = { boxes: new Map(), blocks: before.blocks, alone: before.alone && { ...before.alone }, homes };
  const newcomers = [];
  for (const [id, home] of homes) {
    const was = before.homes.get(id);
    // One whose last people have gone keeps its place.
    if (was?.kind === "head" && was.parent === home.parent) home.kind = "head";
    if (home.kind === "head" && was?.kind !== "head" || home.kind === "in" && !before.blocks.has(home.parent)) return null;
    // A manager whose own manager has gone stays with its people; under a new one everything is arranged anew.
    const stays = was?.parent === home.parent || home.kind === "head" && home.parent === null;
    if (home.kind === "head" && !stays) return null;
    if (was?.kind === home.kind && stays) out.boxes.set(id, before.boxes.get(id));
    else newcomers.push([id, home]);
  }
  for (const [id, { kind, parent }] of newcomers) {
    const top = Math.min(...before.boxes.values().map(({ y }) => y));
    if (kind === "alone") out.alone ??= { x: right(boxesAt(before, "in").filter(({ y }) => y === top)) + 2 * GROUP_GAP, y: top, columns: 1, rows: 1 };
    out.boxes.set(id, freeCell(kind === "alone" ? out.alone : before.blocks.get(parent), [...out.boxes.values()]));
  }
  // The area below everything gives way to a block that has grown into it.
  const above = boxesAt(out, "in");
  const over = above.length && out.alone && !out.alone.rows ? below(above) + GROUP_GAP + AREA_HEAD - out.alone.y : 0;
  if (over > 0) {
    out.alone.y += over;
    for (const [id, { kind }] of homes) if (kind === "alone") out.boxes.set(id, { x: out.boxes.get(id).x, y: out.boxes.get(id).y + over });
  }
  return measured(out);
}

// The arrangement that shows the boxes largest in a window of this shape, but never smaller than `smallest`: what is
// too much for that goes on below the window.
export function bestShape(sessions, windowWidth, windowHeight, smallest) {
  const groups = treesOf(sessions);
  let best = { size: 0 };
  for (let rows = 1; rows <= MOST_ROWS; rows++) {
    for (let columns = 1; columns <= Math.min(MOST_COLUMNS, Math.max(1, groups.alone.length)); columns++) {
      for (const beside of ["topmost", "all", "nothing"]) {
        const shape = { rows, columns, beside };
        const { width, height } = place(groups, shape);
        const size = Math.min(windowWidth / width, Math.max(windowHeight / height, smallest));
        if (size > best.size || (size === best.size && height < best.height)) best = { size, height, shape, fits: Math.min(windowWidth / width, windowHeight / height) };
      }
    }
  }
  return best;
}

export const layout = (sessions, shape) => place(treesOf(sessions), shape);
