import { element } from "/box.js";
import { append } from "/entries.js";
import { call } from "/stream.js";

const NEAR_END = 40;
const NEAR_START = 300;

function createMessageBox(id) {
  const text = element("textarea", { rows: "2", "aria-label": "Message to this session" });
  const send = element("button", { class: "squircle" }, "Send");
  const outcome = element("p", { role: "status" });
  const node = element("form", { hidden: "" }, text, send, outcome);
  node.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!text.value.trim() || send.disabled) return;
    send.disabled = text.readOnly = true;
    outcome.textContent = "Sending";
    const answer = await call("POST", `/api/sessions/${id}/say`, { text: text.value });
    send.disabled = text.readOnly = false;
    if (answer.error) return void (outcome.textContent = `Not delivered: ${answer.error}`);
    text.value = "";
    outcome.textContent = answer.delivered ? "Delivered" : answer.waiting;
  });
  text.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    node.requestSubmit();
  });
  // What became of a message that had to wait. One that never arrived comes back into the box.
  function settled(event) {
    outcome.textContent = event.type === "delivered" ? "Delivered" : "Not delivered: the session ended before it read this";
    if (event.type === "undelivered" && !text.value) text.value = event.text;
  }
  return { node, text, settled, say: (words) => (outcome.textContent = words) };
}

// The conversation of one session: `earlier` puts older entries on top, `add` a new one at the end.
export function createReader(id) {
  const keys = new Set();
  const note = element("p", { class: "note", role: "status" }, "Loading");
  const list = element("div", { class: "entries" });
  const log = element("div", { class: "log", role: "log", tabindex: "0", "aria-label": "Conversation" }, note, list);
  const down = element("button", { class: "down squircle", hidden: "" }, "New below");
  const message = createMessageBox(id);
  const node = element("div", { class: "reader" }, element("div", { class: "view" }, log, down), message.node);
  let before = null;
  let loading = false;
  let following = true;

  const isNew = ({ key }) => !keys.has(key) && keys.add(key);
  const fromEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight;
  const toEnd = () => log.scrollTo(0, log.scrollHeight);
  const load = (from) => call("GET", `/api/sessions/${id}/transcript${from === null ? "" : `?before=${from}`}`);

  async function earlier() {
    loading = true;
    const answer = await load(before);
    loading = false;
    if (answer.error) return void (note.textContent = answer.error);
    before = answer.before;
    const older = element("div");
    answer.entries.filter(isNew).forEach((entry) => append(older, entry));
    const rest = fromEnd();
    list.prepend(...older.children);
    log.scrollTop = log.scrollHeight - log.clientHeight - rest;
    note.textContent = before === null ? (list.children.length ? "Beginning of the conversation" : "Nothing said yet") : "Loading earlier entries";
    if (before !== null && log.scrollTop < NEAR_START) await earlier();
  }

  function add(entry) {
    if (!isNew(entry)) return;
    append(list, entry);
    if (following) toEnd();
    else down.hidden = false;
  }

  async function missed() {
    const answer = await load(null);
    answer.entries?.forEach(add);
  }

  function show({ state }, chat) {
    message.node.hidden = !chat;
    message.text.placeholder = state === "ended" ? "Message to this ended session, wakes it up" : "Message to this session";
  }

  log.addEventListener("scroll", () => {
    following = fromEnd() < NEAR_END;
    if (following) down.hidden = true;
    if (log.scrollTop < NEAR_START && before !== null && !loading) earlier();
  });
  down.addEventListener("click", toEnd);
  new ResizeObserver(() => following && toEnd()).observe(log);
  return { node, earlier, add, missed, show, settled: message.settled, say: message.say, focus: () => (message.node.hidden ? log : message.text).focus() };
}
