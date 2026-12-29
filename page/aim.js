// A click hits only what stood under the pointer before the page changed.
const DOUBLE_CLICK_MS = 500;
const NEAR = 8;
// What may be gone once it was pressed: the second click of a double click was meant for it, not for what lies there then.
const VANISHING = "#bar button, dialog button";
const AIMS = "button, label, summary, input, a, .box";

let pointer = null;
let pressed = null; // where and when something vanishing was pressed
let changed = false; // whether the page has put something else under the resting pointer
let swallows = false; // whether the present press counts for nothing

const here = ({ clientX, clientY }) => ({ x: clientX, y: clientY });
const isRest = (at) => pressed && performance.now() - pressed.at < DOUBLE_CLICK_MS && Math.hypot(at.x - pressed.x, at.y - pressed.y) <= NEAR;

function follow(event) {
  const at = here(event);
  // A finger comes down where it wants to.
  if (event.pointerType === "mouse" && at.x === pointer?.x && at.y === pointer.y) return;
  pointer = at;
  changed = false;
}

function guard(event) {
  // From the keyboard, or by the page itself.
  const isPress = event.type !== "click" || event.detail > 0;
  if (event.type === "pointerdown") swallows = changed || isRest(here(event));
  if (!isPress) return;
  if (event.type === "click" && (swallows ? pressed : event.target.closest(VANISHING))) pressed = { ...here(event), at: performance.now() };
  if (!swallows) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

// What can be pressed where the pointer rests, by names that stay when it is made anew.
function aim() {
  const target = document.elementFromPoint(pointer.x, pointer.y)?.closest(AIMS);
  if (!target) return "";
  const whose = [target.closest("[data-id]")?.dataset.id, target.closest("dialog")?.getAttribute("aria-label")];
  return [...whose, target.matches(".box") ? "box" : target.dataset.name ?? target.className + target.textContent].join(" ");
}

// Two buttons at once: whatever is released of them is no click.
export const dropPress = () => (swallows = true);

// Does `change`, which may move or replace what can be pressed. If then something else lies under the pointer, a click there counts
// only after the pointer has moved.
export function keepAim(change) {
  if (!pointer) return change();
  const before = aim();
  const result = change();
  if (aim() !== before) changed = true;
  return result;
}

if (globalThis.document) {
  for (const type of ["pointermove", "pointerdown"]) addEventListener(type, follow, { capture: true });
  for (const type of ["pointerdown", "mousedown", "click"]) addEventListener(type, guard, { capture: true });
  // A key that is held down presses a button once.
  addEventListener("keydown", (event) => event.repeat && ["Enter", " "].includes(event.key) && event.target.closest?.("button, summary") && event.preventDefault(), { capture: true });
}
