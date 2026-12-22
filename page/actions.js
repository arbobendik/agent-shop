import { element, icon, timeOfDay } from "/box.js";
import { call } from "/stream.js";

const OUTCOME_MS = 8000;

const send = (kind) => async (session, show) => {
  show("Sending", "busy");
  const answer = await call("POST", `/api/sessions/${session.id}/message`, { kind });
  if (answer.error) show(answer.error, "failed");
  else if (answer.waiting) show(answer.waiting, "waits");
  else show(`Delivered ${timeOfDay(answer.at)}`, "done");
};

// The buttons of a box, in the order in which they stand there. run(session, show) says how it went with show(text, state).
const ACTIONS = [
  { name: "warning", symbol: "stopped", label: "Final warning before deletion", run: send("warning") },
  { name: "praise", symbol: "up", label: "Good job, continue", run: send("praise") },
];

// Buttons and the line above them that says what became of a click. They belong to the page: nothing of an agent's
// background can lie on them, and clicks on the background don't reach them.
export function createActions() {
  let session = null;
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
    for (const button of buttons) button.setAttribute("aria-disabled", String(next === "busy"));
    if (next === "done") fading = setTimeout(show, OUTCOME_MS, "", "");
  }
  const buttons = ACTIONS.map(({ name, symbol, label, run }) => {
    const button = element("button", { class: `${name} squircle`, tabindex: "-1", title: label }, element("span", { class: "face squircle" }, icon(symbol)));
    button.addEventListener("click", () => state !== "busy" && run(session, show));
    return button;
  });
  line.addEventListener("click", () => state === "failed" && show("", ""));
  const node = element("div", { class: "actions", role: "group", hidden: "" }, line, element("div", { class: "buttons" }, ...buttons));
  return {
    node,
    buttons,
    update(next, switchedOn) {
      session = next;
      node.hidden = !switchedOn;
      ACTIONS.forEach(({ label }, index) => buttons[index].setAttribute("aria-label", `${label}: ${next.name}`));
    },
    // What became of a message that had to wait.
    settled({ type, at }) {
      if (!awaits) return;
      awaits = false;
      if (type === "delivered") show(`Delivered ${timeOfDay(at)}`, "done");
      else show("Not delivered: the session ended before it read this", "failed");
    },
  };
}
