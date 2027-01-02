import { edged, element } from "/box.js";
import { append } from "/entries.js";
import { call } from "/stream.js";

const NEAR_END = 40;
const NEAR_START = 300;
const MOST_PAGES = 50;

function createMessageBox(id) {
  const text = element("textarea", { rows: "2", "aria-label": "Message to this session" });
  const send = element("button", { class: "squircle" }, "Send");
  const outcome = element("p", { role: "status" });
  const full = element("button", { type: "button", class: "squircle full", hidden: "" }, "Full view");
  const node = element("form", { hidden: "" }, edged(text), send, outcome, full);
  // What puts the full view in place of this one, once it is ready. It waits while words of his stand here or are on their way.
  let leave = null;
  let underway = false;
  let wakes = false;
  const mayLeave = () => leave && !underway && !text.value && leave();
  const giveWay = (go) => {
    leave = go;
    full.hidden = false;
    mayLeave();
  };
  const stay = () => {
    leave = null;
    full.hidden = true;
  };
  full.addEventListener("click", () => leave());
  text.addEventListener("blur", mayLeave);
  const draft = `draft ${id}`;
  const write = (words) => {
    text.value = words;
    if (words) localStorage.setItem(draft, words);
    else localStorage.removeItem(draft);
  };
  text.value = localStorage.getItem(draft) ?? "";
  text.addEventListener("input", () => write(text.value));
  // again: asks what became of words that this page sent before it was loaded anew.
  const sent = `sent ${id}`;
  async function deliver(again) {
    send.disabled = text.readOnly = true;
    outcome.textContent = wakes ? "Waking the session" : "Sending";
    underway = true;
    localStorage.setItem(sent, text.value);
    const answer = await call("POST", `/api/sessions/${id}/say`, { text: text.value, again });
    if (!answer.isAway) localStorage.removeItem(sent);
    send.disabled = text.readOnly = false;
    underway = Boolean(answer.waiting);
    outcome.textContent = answer.error ? `Not delivered: ${answer.error}` : (answer.waiting ?? ["Delivered.", answer.missing].filter(Boolean).join(" "));
    if (answer.error) return;
    write("");
    mayLeave();
  }
  if (text.value && text.value === localStorage.getItem(sent)) deliver(true);
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    if (text.value.trim() && !send.disabled) deliver(false);
  });
  text.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    node.requestSubmit();
  });
  // What became of a message that had to wait. One that never arrived comes back into the box.
  function settled(event) {
    if (!underway) return;
    outcome.textContent = event.type === "delivered" ? "Delivered" : "Not delivered: the session ended before it read this";
    if (event.type === "undelivered" && !text.value) write(event.text);
    underway = false;
    mayLeave();
  }
  return { node, text, settled, giveWay, stay, forEnded: (isEnded) => (wakes = isEnded), say: (words) => (outcome.textContent = words) };
}

// The conversation of one session: `earlier` puts older entries on top, `add` a new one at the end.
// onPath gets a path he clicked, whole or from the session's folder on, and a line. onText is called when the text is there.
export function createReader(id, onPath, onText) {
  const keys = new Set();
  const note = element("p", { class: "note", role: "status" }, "Loading");
  const list = element("div", { class: "entries" });
  const log = element("div", { class: "log", role: "log", tabindex: "0", "aria-label": "Conversation" }, note, list);
  const down = element("button", { class: "down squircle", hidden: "" }, "New below");
  const message = createMessageBox(id);
  const node = element("div", { class: "reader" }, element("div", { class: "view" }, log, down), message.node);
  let folder = null;
  let before = null;
  let loading = false;
  let isRead = false;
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
    isRead = true;
    const older = element("div");
    answer.entries.filter(isNew).forEach((entry) => append(older, entry));
    const rest = fromEnd();
    list.prepend(...older.children);
    log.scrollTop = log.scrollHeight - log.clientHeight - rest;
    note.textContent = before === null ? (list.children.length ? "Beginning of the conversation" : "Nothing said yet") : "Loading earlier entries";
    onText();
    if (before !== null && log.scrollTop < NEAR_START) await earlier();
  }

  let later = null; // what comes while older entries are still being fetched
  function add(entry) {
    if (later) return void later.push(entry);
    if (!isNew(entry)) return;
    append(list, entry);
    if (following) toEnd();
    else down.hidden = false;
  }

  // After a break: page by page back to what is already here.
  let again = false;
  async function missed() {
    again = Boolean(later);
    if (later) return;
    if (!keys.size) return earlier();
    later = [];
    const found = await sinceLast();
    const all = [...found, ...later];
    later = null;
    all.forEach(add);
    if (again) await missed();
  }
  async function sinceLast() {
    const pages = [];
    for (let from = null, met = false; !met && pages.length < MOST_PAGES; ) {
      const answer = await load(from);
      if (answer.error) return [];
      pages.unshift(answer.entries);
      from = answer.before;
      met = from === null || answer.entries.some(({ key }) => keys.has(key));
    }
    return pages.flat();
  }

  function gone() {
    message.node.hidden = true;
    note.textContent = "This session is no longer on the disk";
    log.prepend(note);
  }

  function openPath(event) {
    const { path, line } = event.target.closest(".path")?.dataset ?? {};
    if (!path || (event.key && event.key !== "Enter")) return;
    event.preventDefault();
    onPath(/^[~/]/.test(path) || !folder ? path : `${folder}/${path}`, Number(line) || null);
  }
  list.addEventListener("click", openPath);
  list.addEventListener("keydown", openPath);

  function show({ state, folder: its }, chat) {
    folder = its;
    message.node.hidden = !chat;
    message.forEnded(state === "ended");
    message.text.placeholder = state === "ended" ? "Message to this ended session, wakes it up" : "Message to this session";
  }

  // A new size moves the text, too, and that is told as scrolling before the observer below hears of the size.
  let size = "";
  const hasNewSize = () => size !== (size = `${log.clientWidth} ${log.clientHeight}`);
  log.addEventListener("scroll", () => {
    if (hasNewSize()) return following && toEnd();
    following = fromEnd() < NEAR_END;
    if (following) down.hidden = true;
    if (log.scrollTop < NEAR_START && before !== null && !loading) earlier();
  });
  down.addEventListener("click", toEnd);
  new ResizeObserver(() => {
    hasNewSize();
    if (following) toEnd();
  }).observe(log);
  const stay = () => {
    message.stay();
    node.hidden = false;
  };
  return { node, hasText: () => isRead, giveWay: message.giveWay, stay, earlier, add, missed, show, gone, settled: message.settled, say: message.say, focus: () => (message.node.hidden ? log : message.text).focus() };
}
