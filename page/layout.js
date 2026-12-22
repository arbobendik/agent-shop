// Places the sessions in the order given. One unit is the side of a box; the graph multiplies by its zoom.
const GAP = 0.15;
const LEVEL_GAP = 0.3;
const GROUP_GAP = 0.34;
const AREA_HEAD = 0.24;
const AREA_PAD = 0.12;
const MOST_ROWS = 12;
const MOST_COLUMNS = 40;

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

// Workers of one manager as a block of at most `rows` rows, a line above every row and one between two columns.
function placeBlock(nodes, rows, x, y, out) {
  const columns = Math.ceil(nodes.length / rows);
  const step = 1 + GAP;
  const trunk = x + Math.floor(columns / 2) * step - GAP / 2;
  nodes.forEach((node, index) => {
    const left = x + (index % columns) * step;
    const top = y + Math.floor(index / columns) * step;
    out.boxes.set(node.id, { x: left, y: top });
    out.lines.push(`M${trunk} ${y - GAP / 2}V${top - GAP / 2}H${left + 0.5}V${top}`);
  });
  return { width: columns * step - GAP, bottom: y + Math.ceil(nodes.length / columns) * step - GAP, joint: trunk };
}

function placeTree(node, rows, x, y, out) {
  const childTop = y + 1 + LEVEL_GAP;
  const joints = [];
  let left = x;
  let bottom = y + 1;
  const add = (placed) => {
    joints.push(placed.joint);
    left += placed.width + GROUP_GAP;
    bottom = Math.max(bottom, placed.bottom);
  };
  for (const child of node.children.filter((child) => child.children.length)) {
    const placed = placeTree(child, rows, left, childTop, out);
    out.lines.push(`M${placed.joint} ${childTop - GAP / 2}V${childTop}`);
    add(placed);
  }
  const workers = node.children.filter((child) => !child.children.length);
  if (workers.length) add(placeBlock(workers, rows, left, childTop, out));
  const width = Math.max(1, left - GROUP_GAP - x);
  const centre = x + width / 2;
  out.boxes.set(node.id, { x: centre - 0.5, y });
  for (const joint of joints) out.lines.push(`M${centre} ${y + 1}V${childTop - GAP / 2}H${joint}`);
  return { width, bottom, joint: centre };
}

function placeAlone(nodes, columns, x, y, out) {
  const step = 1 + GAP;
  const width = Math.min(columns, nodes.length) * step - GAP;
  const height = Math.ceil(nodes.length / columns) * step - GAP;
  nodes.forEach((node, index) => out.boxes.set(node.id, { x: x + (index % columns) * step, y: y + Math.floor(index / columns) * step }));
  out.alone = { x: x - AREA_PAD, y: y - AREA_HEAD, width: width + 2 * AREA_PAD, height: height + AREA_HEAD + AREA_PAD };
}

// `beside` puts the sessions without a manager next to the topmost box, otherwise they stand below everything.
function place({ trees, alone }, { rows, columns, beside }) {
  const out = { boxes: new Map(), lines: [], alone: null };
  const aloneHeight = AREA_HEAD + Math.ceil(alone.length / columns) * (1 + GAP) - GAP + AREA_PAD;
  const top = alone.length && beside ? Math.max(0, aloneHeight - 1 - LEVEL_GAP / 2) : 0;
  let left = 0;
  let bottom = top;
  for (const tree of trees) {
    const placed = placeTree(tree, rows, left, top, out);
    left += placed.width + 2 * GROUP_GAP;
    bottom = Math.max(bottom, placed.bottom);
  }
  if (alone.length && beside) {
    const last = trees.length ? out.boxes.get(trees.at(-1).id).x + 1 + 2 * GROUP_GAP : AREA_PAD;
    placeAlone(alone, columns, last, AREA_HEAD, out);
  }
  if (alone.length && !beside) placeAlone(alone, columns, AREA_PAD, bottom + GROUP_GAP + AREA_HEAD, out);
  const edges = [...out.boxes.values()];
  out.width = Math.max(1, ...edges.map((box) => box.x + 1), out.alone ? out.alone.x + out.alone.width : 0);
  out.height = Math.max(1, ...edges.map((box) => box.y + 1), out.alone ? out.alone.y + out.alone.height : 0);
  return out;
}

// The arrangement that shows the boxes largest in a window of this shape, but never smaller than `smallest`: what is
// too much for that goes on below the window.
export function bestShape(sessions, windowWidth, windowHeight, smallest) {
  const groups = treesOf(sessions);
  let best = { size: 0 };
  for (let rows = 1; rows <= MOST_ROWS; rows++) {
    for (let columns = 1; columns <= Math.min(MOST_COLUMNS, Math.max(1, groups.alone.length)); columns++) {
      for (const beside of [true, false]) {
        const shape = { rows, columns, beside };
        const { width, height } = place(groups, shape);
        const size = Math.min(windowWidth / width, Math.max(windowHeight / height, smallest));
        if (size > best.size || (size === best.size && height < best.height)) best = { size, height, shape };
      }
    }
  }
  return best;
}

export const layout = (sessions, shape) => place(treesOf(sessions), shape);
