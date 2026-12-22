import { element, timeOfDay } from "/box.js";
import { pathFinder, pathLink, wholePath } from "/paths.js";
import { formatted, withoutMarks } from "/text.js";

const FIRST_LINE = 160;
const STEPS = ["tool", "result", "thinking"];

const clock = (at) => element("time", { title: new Date(at).toLocaleString() }, timeOfDay(at));

const shortened = (length) => (length ? [element("em", {}, `Shortened, ${length.toLocaleString()} characters in full`)] : []);

function spoken({ at, role, from, text, error, length }) {
  const who = { user: from ? `From ${from}` : "Message", assistant: "Claude", system: "Note" }[role];
  return element("article", { class: `entry ${role}${role === "user" ? " squircle" : ""}${error ? " bad" : ""}` }, element("h3", {}, who, clock(at)), ...formatted(role === "assistant" ? text : withoutMarks(text)), ...shortened(length));
}

const FILE_TOOLS = ["Read", "Edit", "MultiEdit", "Write", "NotebookEdit"];
const places = (text, tool) => (FILE_TOOLS.includes(tool) ? [pathLink(text, text)] : [wholePath(text) ?? pathFinder()(text)].flat());

function step({ at, role, text, tool, call, length }) {
  const what = tool ?? (role === "thinking" ? "Thinking" : "Result");
  const first = element("span", { class: "first" }, element("b", {}, what), ` ${text.trim().split("\n", 1)[0].slice(0, FIRST_LINE)}`);
  return element("details", { "data-call": call ?? "", "data-what": what }, element("summary", {}, first, clock(at)), element("pre", { class: "squircle" }, ...places(text, tool)), ...shortened(length));
}

// What was done between two messages stands folded behind one line, failures counted on it.
function describe(steps) {
  const done = [...steps.children].slice(1);
  const failed = done.filter((one) => one.matches(".bad")).length;
  const kinds = Object.entries(Object.groupBy(done, ({ dataset }) => dataset.what)).map(([what, { length }]) => (length > 1 ? `${what} ${length}` : what));
  steps.firstElementChild.replaceChildren(kinds.join(", "), ...(failed ? [element("strong", { class: "stopped" }, ` ${failed} failed`)] : []));
}

// A result goes into the step it belongs to, everything else to the end.
export function append(place, entry) {
  if (!STEPS.includes(entry.role)) return place.append(spoken(entry));
  const asked = entry.role === "result" && place.querySelector(`[data-call="${CSS.escape(entry.call)}"]`);
  const steps = asked ? asked.parentNode : place.lastElementChild?.matches(".steps") ? place.lastElementChild : element("details", { class: "steps" }, element("summary"));
  if (!steps.parentNode) place.append(steps);
  const one = asked || steps.appendChild(step(entry));
  if (asked) one.append(element("pre", { class: "result squircle" }, ...places(entry.text)), ...shortened(entry.length));
  one.classList.toggle("bad", Boolean(entry.error));
  describe(steps);
}
