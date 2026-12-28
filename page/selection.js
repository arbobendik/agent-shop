const KEPT = "selected";

// The sessions he has selected, by id. They stay so over a reload of the page, in this window alone.
let selected = new Set(JSON.parse(sessionStorage.getItem(KEPT) ?? "[]"));
let tell = () => {};
export const onSelected = (then) => (tell = then);
export const isSelected = (id) => selected.has(id);
export const allSelected = () => [...selected];

export function select(ids) {
  const next = new Set(ids);
  if (next.size === selected.size && next.isSubsetOf(selected)) return;
  selected = next;
  sessionStorage.setItem(KEPT, JSON.stringify([...selected]));
  tell();
}

export const selectMore = (ids) => select([...selected, ...ids]);
export const toggle = (id) => (selected.has(id) ? select([...selected].filter((other) => other !== id)) : selectMore([id]));
export const keepSelected = (stays) => select([...selected].filter(stays));

// The boxes, each one wide and high, that a rectangle between these two corners touches.
export function touched(boxes, a, b) {
  const meets = (at, from, to) => at <= Math.max(from, to) && at + 1 >= Math.min(from, to);
  return [...boxes].filter(([, { x, y }]) => meets(x, a.x, b.x) && meets(y, a.y, b.y)).map(([id]) => id);
}
