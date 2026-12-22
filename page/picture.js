import { element } from "/box.js";
import { sizeOf } from "/dialog.js";

// Points of the screen for one point of the picture.
const MOST = 32;
const SMALL_ONE = 4;
const WHEEL_SPEED = 0.002;
const WHEEL_LINE = 33;
const KEY_ZOOM = 1.25;
const KEY_STEP = 60;
const A_CLICK = 4;
const TORN = "The end of this picture is missing: the file is damaged or not finished.";
const DAMAGED = "This picture can't be shown: the file is damaged or not finished.";

// A picture that fits its place. A click shows its real points, the wheel any size, and it moves with the pointer.
// A new version of it takes the place of the last one, at the same size.
export function pictureView(name) {
  const note = element("p", { class: "note", role: "status" });
  const ground = element("div", { class: "ground", tabindex: "0", role: "group", "aria-label": name });
  const facts = element("p", { class: "size" });
  const link = element("p", { class: "note" });
  let told = {};
  let picture = null;
  let bytes = 0;
  let fits = true;
  let [scale, left, top] = [1, 0, 0];

  const least = () => Math.min(1 / devicePixelRatio, ground.clientWidth / picture.width, ground.clientHeight / picture.height);
  // In the middle while there is room, otherwise without a gap at an edge.
  const held = (place, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, place)));
  function draw() {
    if (!picture) return;
    if (fits) scale = least();
    left = held(left, picture.width * scale, ground.clientWidth);
    top = held(top, picture.height * scale, ground.clientHeight);
    picture.node.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    picture.node.classList.toggle("points", scale * devicePixelRatio >= 2);
    facts.textContent = `${picture.width} × ${picture.height} pixels, ${sizeOf(bytes)}, at ${Math.round(100 * scale * devicePixelRatio)} %`;
  }
  // The point of the picture at x, y stays there.
  function zoom(wanted, x = ground.clientWidth / 2, y = ground.clientHeight / 2) {
    if (!picture) return;
    const next = Math.min(MOST / devicePixelRatio, Math.max(least(), wanted));
    left = x - ((x - left) * next) / scale;
    top = y - ((y - top) * next) / scale;
    fits = next === least();
    scale = next;
    draw();
  }
  function move(x, y) {
    left += x;
    top += y;
    draw();
  }

  async function load({ url, version, size, isTorn }) {
    const node = element("img", { src: url, alt: name, draggable: "false" });
    const works = await node.decode().then(() => true, () => false);
    if (version !== told.version) return;
    note.textContent = !works ? DAMAGED : isTorn ? TORN : "";
    if (!works) return;
    const next = { node, width: node.naturalWidth, height: node.naturalHeight };
    // An SVG may have no size of its own, and would then take that of its place.
    Object.assign(node.style, { width: `${next.width}px`, height: `${next.height}px` });
    if (picture) scale *= picture.width / next.width;
    picture = next;
    bytes = size;
    ground.replaceChildren(node);
    draw();
  }
  function show(file) {
    const isNew = file.version !== told.version;
    told = file;
    link.textContent = file.real && file.real !== file.path ? `A link to ${file.real}` : "";
    if (file.error) note.textContent = file.error;
    else if (isNew) load(file);
  }

  const inside = ({ clientX, clientY }) => {
    const { left, top } = ground.getBoundingClientRect();
    return [clientX - left, clientY - top];
  };
  ground.addEventListener("wheel", (event) => {
    event.preventDefault();
    const turned = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * WHEEL_LINE : event.deltaY;
    zoom(scale * Math.exp(-turned * WHEEL_SPEED), ...inside(event));
  }, { passive: false });
  let from = null;
  ground.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    from = { x: event.clientX, y: event.clientY, moved: false };
    ground.setPointerCapture(event.pointerId);
  });
  ground.addEventListener("pointermove", ({ clientX, clientY }) => {
    if (!from || (!from.moved && Math.hypot(clientX - from.x, clientY - from.y) < A_CLICK)) return;
    ground.classList.add("moving");
    move(clientX - from.x, clientY - from.y);
    from = { x: clientX, y: clientY, moved: true };
  });
  ground.addEventListener("pointerup", (event) => {
    if (!from || from.moved || !picture) return;
    const real = 1 / devicePixelRatio;
    zoom(!fits ? 0 : least() < real ? real : SMALL_ONE * real, ...inside(event));
  });
  ground.addEventListener("lostpointercapture", () => {
    from = null;
    ground.classList.remove("moving");
  });
  const KEYS = {
    "+": () => zoom(scale * KEY_ZOOM), "-": () => zoom(scale / KEY_ZOOM), 0: () => zoom(0), 1: () => zoom(1 / devicePixelRatio),
    ArrowLeft: () => move(KEY_STEP, 0), ArrowRight: () => move(-KEY_STEP, 0), ArrowUp: () => move(0, KEY_STEP), ArrowDown: () => move(0, -KEY_STEP),
  };
  ground.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || !KEYS[event.key]) return;
    event.preventDefault();
    KEYS[event.key]();
  });
  new ResizeObserver(draw).observe(ground);
  return { node: ground, below: [note, link, facts], show };
}
