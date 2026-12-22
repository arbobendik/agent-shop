import { edged, element } from "/box.js";
import { call } from "/stream.js";

const PLACES = { headless: "without a window", editor: "in VSCodium", terminal: "in a terminal" };

const STAYS = " Your text below stays here: this session takes none for the end of its turn now.";

// How his words arrive in a session that another process runs, and what they can't do there.
const arrival = ({ kind, canKeep }) => `It runs ${PLACES[kind]}: what you write above arrives as a message from another Claude session. `
  + `That can't approve anything (a merge, an install, a purchase); only you in the session itself can${canKeep ? ", or \"Send as mine when its turn ends\"" : ""}.`;

// Below a chat whose session another process runs: how his words arrive there, and a message that waits for the end of
// the turn and then is his own input.
export function createLater(id) {
  const path = `/api/sessions/${id}/say`;
  const draft = `later ${id}`;
  const hint = element("p", {});
  const start = element("button", { type: "button", class: "squircle" }, "Send as mine when its turn ends");
  const text = element("textarea", { rows: "2", "aria-label": "Message for the end of its turn" });
  const keep = element("button", { class: "squircle" }, "Send when its turn ends");
  const form = element("form", {}, edged(text), keep);
  const words = element("blockquote", {});
  const now = element("button", { type: "button", class: "squircle" }, "Send now");
  const back = element("button", { type: "button", class: "squircle" }, "Take it back");
  const kept = element("div", { class: "kept" }, words, now, back);
  const outcome = element("p", { role: "status" });
  const node = element("div", { class: "later", hidden: "" }, hint, start, form, kept, outcome);
  let session = null;
  let writing = false;

  function write(value) {
    text.value = value;
    if (value) localStorage.setItem(draft, value);
    else localStorage.removeItem(draft);
  }
  write(localStorage.getItem(draft) ?? "");
  text.addEventListener("input", () => write(text.value));

  function draw() {
    const { state, kind, canKeep } = session;
    const waits = session.kept;
    const elsewhere = state !== "ended" && kind !== "panel";
    writing ||= text.value !== "";
    // It would go at once and as another session's message, not as his own input at the end of the turn.
    const stuck = writing && state !== "ended" && !canKeep;
    node.hidden = !elsewhere && !waits && !writing;
    hint.textContent = waits ? waits.error ?? "Waits for the end of its turn, then it is your own input:"
      : (elsewhere ? arrival(session) : state === "ended" ? "Its turn is over." : "What you write above is your own input.") + (stuck ? STAYS : "");
    hint.classList.toggle("stopped", Boolean(waits?.error));
    start.hidden = Boolean(waits) || writing || !canKeep;
    form.hidden = Boolean(waits) || !writing;
    keep.hidden = stuck;
    keep.textContent = canKeep ? "Send when its turn ends" : "Send";
    kept.hidden = !waits;
    words.textContent = waits?.text ?? "";
  }

  // One request after the other; what went wrong stands below.
  async function act(button, work) {
    if (button.ariaDisabled === "true") return;
    button.ariaDisabled = "true";
    outcome.textContent = "";
    const { error, waiting } = await work();
    outcome.textContent = error ?? waiting ?? "";
    button.ariaDisabled = "false";
    draw();
  }
  start.addEventListener("click", () => {
    writing = true;
    draw();
    text.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!text.value.trim() || keep.hidden) return;
    act(keep, async () => {
      const answer = await call("POST", path, { text: text.value, ...(session.canKeep && { when: "turn-end" }) });
      if (!answer.error) write("");
      writing = Boolean(answer.error);
      return answer;
    });
  });
  text.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !text.value) {
      writing = false;
      draw();
      start.focus();
    }
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });
  // If it has just been given, there is nothing to take back.
  async function take() {
    const answer = await call("DELETE", path);
    if (answer.text) write(answer.text);
    return answer.delivered ? { waiting: "It has just been delivered." } : answer;
  }
  back.addEventListener("click", () => act(back, take));
  now.addEventListener("click", () => act(now, async () => {
    const taken = await take();
    if (!taken.text) return taken;
    const answer = await call("POST", path, { text: taken.text });
    if (!answer.error) write("");
    writing = Boolean(answer.error);
    return answer;
  }));

  return {
    node,
    // Without a session, or while messages are switched off, there is nothing to say here.
    show(next, chat) {
      session = next;
      if (next && chat) draw();
      else node.hidden = true;
    },
  };
}
