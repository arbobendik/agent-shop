const BACKGROUND_ORIGIN = `http://127.0.0.1:${Number(location.port) + 1}`;
const STALE_MS = 15 * 60_000;

export const STATES = { busy: "Working", idle: "Idle", waiting: "Needs answer", stopped: "Stopped", ended: "Ended" };
export const TROUBLE = { stopped: "Stopped", tests: "Tests fail" };

export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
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

// What the rim shows: a question to answer first, then a stop in the middle of a turn, then the plain state. How a
// session without a manager ended long ago is no alarm; its card still has the sign.
export function look({ state, trouble, manager }) {
  const alarming = trouble?.kind === "stopped" && state !== "waiting" && (state !== "ended" || manager !== null);
  return alarming ? "stopped" : state;
}

function fact(name, value, label, tone, detail = "") {
  const node = element("li", { class: tone }, icon(name), String(value), element("span", { class: "label" }, ` ${label}`));
  node.title = `${value} ${label}${detail}`;
  return node;
}

// The part a worker's name shares with its manager's stands back, so that the rest can be found quickly.
function nameParts(name, managerName) {
  let shared = 0;
  while (shared < name.length && name[shared] === managerName[shared]) shared++;
  const start = name.lastIndexOf("-", shared - 1) + 1;
  const breakable = (text) => text.split(/(?<=-)(?=.{3})/).flatMap((part) => [part, element("wbr")]);
  return [element("span", { class: "shared" }, ...breakable(name.slice(0, start))), ...breakable(name.slice(start))];
}

const count = (name, value, label, since, last) => fact(name, value, label, value ? "bad" : "", [
  since && ` since ${new Date(since).toLocaleTimeString([], { timeStyle: "short" })}`,
  last && `. Last, ${ago(last.at)}: ${last.text}`].filter(Boolean).join(""));

function card({ name, title, state, lastActivity, trouble, facts, background }, managerName) {
  const old = state === "busy" && background && Date.now() - background.at > STALE_MS;
  const symbol = (className, name, word, title) => element("span", { class: `symbol ${className}`, title }, icon(name), element("span", { class: "word" }, word));
  const head = element("h3", {}, symbol(state, state, STATES[state], STATES[state]));
  if (trouble) head.append(symbol("stopped", "stopped", TROUBLE[trouble.kind], `${TROUBLE[trouble.kind]}: ${trouble.text} (${ago(trouble.at)})`));
  head.append(element("span", { class: "name", title: name }, ...nameParts(name, managerName)));
  return [
    head,
    element("p", { class: "title" }, title ?? "No title"),
    element("ul", { class: "facts" },
      count("errors", facts.errors, "errors", facts.since, facts.lastError),
      count("tests", facts.failedTests, "failed tests", facts.since, facts.lastFailedTest),
      fact("background", background ? ago(background.at) : "–", background ? "since the last background" : "no background yet", old ? "old" : ""),
      fact("activity", ago(lastActivity), "since the last activity", "")),
  ];
}

export function createBox() {
  const field = element("div", { class: "field squircle", inert: "" });
  const front = element("div", { class: "card squircle" });
  const edge = element("div", { class: "edge squircle" }, front);
  const node = element("article", { class: "box", tabindex: "-1" },
    element("div", { class: "halo squircle" }), element("div", { class: "rim squircle" }), field, edge);
  return { node, field, front, backgroundAt: null };
}

// The old background stays, on top, until the new one is there.
function showBackground(box, { id, background }) {
  box.backgroundAt = background?.at ?? null;
  const old = [...box.field.children];
  if (!background) return box.field.replaceChildren();
  const frame = element("iframe", { sandbox: "", title: "", src: `${BACKGROUND_ORIGIN}/background/${id}?at=${background.at}` });
  frame.onload = () => old.forEach((previous) => previous.remove());
  box.field.prepend(frame);
}

export function updateBox(box, session, managerName) {
  const { name, title, state, trouble, facts } = session;
  const words = [name, STATES[state], trouble && `${TROUBLE[trouble.kind]}: ${trouble.text}`, title, `${facts.errors} errors`, `${facts.failedTests} failed tests`];
  box.node.dataset.look = look(session);
  box.node.classList.toggle("bare", !session.background);
  box.node.setAttribute("aria-label", words.filter(Boolean).join(", "));
  box.front.replaceChildren(...card(session, managerName));
  if ((session.background?.at ?? null) !== box.backgroundAt) showBackground(box, session);
}
