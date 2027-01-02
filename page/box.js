import { momentOf } from "/machines.js";
import { createShow, isOld } from "/show.js";

const FRAMES_PORT = Number(location.port) + 1;
// What comes from another machine has an origin of its own, one for each container, so that none reaches into another one's frames.
export const framesOf = ({ frames }) => `http://${frames ? `${frames}.localhost` : "127.0.0.1"}:${FRAMES_PORT}`;
// Where a picture of it lies. Only a path counts: anything else could name another host.
export const pictureOf = (session, address) => (String(address).startsWith("/") ? framesOf(session) + address : "");
const STALE_MS = 15 * 60_000;

export const STATES = { busy: "Working", idle: "Idle", waiting: "Needs answer", stopped: "Stopped", ended: "Ended" };
export const TROUBLE = { stopped: "Stopped", tests: "Tests fail" };

export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// A field to write in within an edge of its own: an outline would be cut off with the corners.
export function edged(field) {
  field.classList.add("squircle");
  return element("span", { class: "edged squircle" }, field);
}

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#${name}`);
  svg.append(use);
  return svg;
}

export function ago(time) {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

// What the rim shows: a question to answer first, also one of a copy or swap, then a stop in the middle of a turn, then the plain state. How a
// session without a manager ended long ago is no alarm; its card still has the sign.
export function look({ state, trouble, manager, job, away }) {
  if (away) return "away";
  if (job?.needs) return "waiting";
  const alarming = trouble?.kind === "stopped" && state !== "waiting" && (state !== "ended" || manager !== null);
  return alarming ? "stopped" : state;
}

function fact(name, value, label, tone, detail = "") {
  const node = element("li", { class: `${name} ${tone}` }, icon(name), String(value), element("span", { class: "label" }, ` ${label}`));
  node.title = `${value} ${label}${detail}`;
  return node;
}

// The part a worker's name shares with its manager's stands back, so that the rest can be found quickly.
export function nameParts(name, managerName) {
  let shared = 0;
  while (shared < name.length && name[shared] === managerName[shared]) shared++;
  const start = name.lastIndexOf("-", shared - 1) + 1;
  const breakable = (text) => text.split(/(?<=-)(?=.{3})/).flatMap((part) => [part, element("wbr")]);
  return [element("span", { class: "shared" }, ...breakable(name.slice(0, start))), ...breakable(name.slice(start))];
}

export const timeOfDay = (time) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const count = (name, value, label, since, last) => fact(name, value, label, value ? "bad" : "", [
  since && ` since ${timeOfDay(since)}`,
  last && `. Last, ${ago(last.at)}: ${last.text}`].filter(Boolean).join(""));

const symbol = (className, name, word, title) =>
  element("span", { class: `symbol ${className}`, title }, icon(name), element("span", { class: "word" }, word));

export function symbols({ state, trouble, away }) {
  if (away) return [symbol("away", "machine", "Away", "Its machine can't be reached")];
  const shown = [symbol(state, state, STATES[state], STATES[state])];
  const why = trouble && `${TROUBLE[trouble.kind]}: ${trouble.text} (${ago(trouble.at)})`;
  if (trouble) shown.push(symbol("stopped", "stopped", TROUBLE[trouble.kind], why));
  return shown;
}

// Of a machine that is away no age is known, only when it was.
export function factItems({ state, lastActivity, facts, background, show, away }) {
  const age = away ? (time) => momentOf(time, { short: true }) : ago;
  const shownAt = Math.max(background?.at ?? 0, show.picture?.at ?? 0);
  const old = background ? state === "busy" && Date.now() - background.at > STALE_MS : show.picture && isOld(show.picture);
  return [
    count("errors", facts.errors, "errors", facts.since, facts.lastError),
    count("tests", facts.failedTests, "failed tests", facts.since, facts.lastFailedTest),
    fact("background", shownAt ? age(shownAt) : "–", shownAt ? (away ? "the last picture" : "since the last picture") : "no picture yet", old && !away ? "old" : ""),
    fact("activity", age(lastActivity), away ? "the last activity" : "since the last activity", ""),
  ];
}

const card = (session, managerName) => [
  element("h3", {}, ...symbols(session), element("span", { class: "name", title: session.name }, ...nameParts(session.name, managerName)),
    ...(session.background && session.show.eta === null && session.state !== "ended" && !session.away ? [" ", element("span", { class: "no-eta" }, "no ETA")] : [])),
  element("p", { class: "title" }, session.title ?? "No title"),
  element("ul", { class: "facts" }, ...factItems(session)),
];

export function createBox() {
  const show = createShow();
  const frames = element("div", { class: "frames" });
  const field = element("div", { class: "field squircle", inert: "" }, show.picture, frames, show.words);
  const front = element("div", { class: "card squircle" });
  const edge = element("div", { class: "edge squircle" }, front);
  const open = element("button", { class: "open", tabindex: "-1" });
  const node = element("article", { class: "box" },
    element("div", { class: "halo squircle" }), element("div", { class: "ring squircle" }), element("div", { class: "rim squircle" }), field, open, edge, element("span", { class: "tick" }, icon("tick")));
  const plate = element("span", { class: "plate", hidden: "" });
  node.append(plate);
  return { node, frames, show, open, front, plate, backgroundAt: null };
}

// The old background stays, on top, until the new one is there.
function showBackground(box, { id, background, frames }) {
  box.backgroundAt = background?.at ?? null;
  const old = [...box.frames.children];
  if (!background) return box.frames.replaceChildren();
  const frame = element("iframe", { sandbox: "", title: "", src: `${framesOf({ frames })}/background/${id}?at=${background.at}` });
  frame.onload = () => old.forEach((previous) => previous.remove());
  box.frames.prepend(frame);
}

export function updateBox(box, session, managerName) {
  const { name, title, state, trouble, facts, machine, away } = session;
  box.plate.hidden = !machine;
  box.plate.textContent = away ? `${machine}, away` : machine ?? "";
  // Nothing can be fetched from there; what is drawn already stays.
  if (!away && (session.background?.at ?? null) !== box.backgroundAt) showBackground(box, session);
  const shown = box.show.update(session, box.frames.childElementCount > 0);
  const words = [`Open ${name}`, machine && `on ${machine}`, away ? "" : STATES[state], trouble && `${TROUBLE[trouble.kind]}: ${trouble.text}`, shown, title, `${facts.errors} errors`, `${facts.failedTests} failed tests`];
  box.node.dataset.look = look(session);
  box.open.setAttribute("aria-label", words.filter(Boolean).join(", "));
  box.open.title = title && !shown.includes(title) ? `${shown}\n${title}` : shown;
  box.node.classList.toggle("has-picture", Boolean(session.show.picture) && !session.background);
  box.front.replaceChildren(...card(session, managerName));
}
