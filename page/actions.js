import { element, icon, timeOfDay } from "/box.js";
import { copy, swap } from "/copy.js";
import { present } from "/job.js";
import { lostJob } from "/lost.js";
import { call } from "/stream.js";
import { wipe } from "/wipe.js";

const OUTCOME_MS = 8000;
// While one of these goes on, no further click counts.
const OCCUPIED = { busy: "Another message to it is on its way.", job: "A copy, swap, move or deletion of it is going on.", lost: "Its container is gone." };
// One whose container is gone can only be brought back, or deleted.
export const isFree = (state, name) => !(state in OCCUPIED) || (state === "lost" && name === "wipe");

const send = (kind, key) => async (session, show) => {
  show("Sending", "busy");
  const answer = await call("POST", `/api/sessions/${session.id}/message`, { kind, key });
  if (answer.error) show(answer.error, "failed");
  else if (answer.waiting) show(answer.waiting, "waits");
  else show(`Delivered ${timeOfDay(answer.at)}`, "done");
  return answer;
};

// The buttons of a box, in the order in which they stand there. run(session, show, manager) says how it went with show(text, state).
// forAll: its word in the bar for all selected.
export const ACTIONS = [
  { name: "wipe", symbol: "close", label: "Delete for good", forAll: "Delete", run: wipe },
  { name: "warning", symbol: "stopped", label: "Final warning before deletion", forAll: "Warning", run: send("warning") },
  { name: "praise", symbol: "up", label: "Good job, continue", forAll: "Good job", run: send("praise") },
  { name: "copy", symbol: "copy", label: "Copy into a new session", forAll: "Copy", run: copy },
  { name: "swap", symbol: "swap", label: "Swap for a new session, then delete", forAll: "Swap", run: swap },
];

// Buttons and the line above them that says what became of a click. They belong to the page: nothing of an agent's
// background can lie on them, and clicks on the background don't reach them.
export function createActions() {
  let session = null;
  let manager = "";
  let state = "";
  let fading = 0;
  // Whether a message still waits to be read: what becomes of it is said even after a later click.
  let awaits = false;
  const words = element("span", { class: "face squircle", tabindex: "-1" });
  const line = element("p", { class: "line squircle", role: "status", hidden: "" }, words);
  function show(text, next) {
    clearTimeout(fading);
    state = next;
    words.textContent = line.title = text;
    line.className = `line squircle ${next}`;
    line.hidden = !text;
    if (next === "waits") awaits = true;
    buttons.forEach((button, index) => button.setAttribute("aria-disabled", String(!isFree(next, ACTIONS[index].name))));
    if (next === "done") fading = setTimeout(show, OUTCOME_MS, "", "");
  }
  const buttons = ACTIONS.map(({ name, symbol, label, run }, place) => {
    const face = icon(symbol);
    face.classList.add("face", "squircle");
    const button = element("button", { class: `${name} squircle`, tabindex: "-1", title: label }, face);
    button.style.setProperty("--place", place);
    button.addEventListener("click", () => isFree(state, name) && run(session, show, manager));
    return button;
  });
  // A longer work on this session: its present step with what he can do, until it is done or he has read that it failed.
  let told = "";
  let standing = "";
  function showJob(job) {
    const news = job ? JSON.stringify([job.id, job.step, job.text, job.needs, job.error, job.bytes]) : "";
    if (news === told) return;
    told = news;
    if (!job) return ["job", "lost"].includes(state) && show("", "");
    const { words: text, buttons: choices } = job.buttons ? job : present(session, job);
    // While files are carried only the words change, every second: the buttons stay, so that a click on one isn't lost.
    const kind = JSON.stringify([job.id, job.step, job.needs]);
    const old = kind === standing && job.step === "carrying" && state === "job" && words.querySelector(".words");
    standing = kind;
    if (old) return (old.textContent = line.title = text);
    show(text, ["failed", "lost"].includes(job.step) ? job.step : "job");
    line.classList.toggle("asks", Boolean(job.needs));
    if (choices.length) words.replaceChildren(element("span", { class: "words" }, text), element("span", { class: "choices" }, ...choices.map(({ label, press }) => {
      const button = element("button", { class: "squircle", tabindex: buttons[0].getAttribute("tabindex") }, label);
      button.addEventListener("click", async () => {
        const problem = await press();
        words.querySelector(".problem")?.remove();
        if (problem) words.append(element("span", { class: "problem" }, problem));
      });
      return button;
    })));
  }
  line.addEventListener("click", ({ target }) => state === "failed" && !target.closest("button") && show("", ""));
  const node = element("div", { class: "actions", role: "group", hidden: "" }, line, element("div", { class: "buttons" }, ...buttons));
  return {
    node,
    buttons,
    update(next, switchedOn, managerName) {
      session = next;
      manager = managerName;
      node.hidden = !switchedOn;
      showJob(lostJob(next) ?? next.job);
      ACTIONS.forEach(({ label }, index) => buttons[index].setAttribute("aria-label", `${label}: ${next.name}`));
    },
    tell: (kind, key) => (state in OCCUPIED ? { error: OCCUPIED[state] } : send(kind, key)(session, show)),
    // What became of a message that had to wait.
    settled({ type, at }) {
      if (!awaits) return;
      awaits = false;
      if (type === "delivered") show(`Delivered ${timeOfDay(at)}`, "done");
      else show("Not delivered: the session ended before it read this", "failed");
    },
  };
}
