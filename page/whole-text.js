import { element } from "/box.js";
import { call } from "/stream.js";

const numbers = (count) => element("pre", { class: "numbers", "aria-hidden": "true" }, Array.from({ length: count }, (_, index) => index + 1).join("\n"));

// Shows a whole text; `selection` marks its lines and brings them into view.
export function textView({ text }) {
  const lines = element("pre", {}, text);
  const node = element("div", { class: "file", tabindex: "0" }, numbers(text.split("\n").length), lines);
  function select({ start, end }) {
    const all = text.split("\n");
    const mark = element("mark", {}, all.slice(start.line, end.line + 1).join("\n"));
    const part = (from, to) => all.slice(from, to).map((line) => `${line}\n`).join("");
    lines.replaceChildren(part(0, start.line), mark, `\n${part(end.line + 1)}`);
    mark.scrollIntoView({ block: "center" });
  }
  return { node, select };
}

// The same for a file that the service looks after: a new version takes the place of the last one, at the same height.
export function openedTextView(name, button, line) {
  const node = element("div", { class: "opened" });
  const note = element("p", { class: "note", role: "status" });
  let shown = null;
  async function show({ id, version, error }) {
    note.textContent = error ?? "";
    if (error || version === shown) return;
    const isFirst = !shown;
    shown = version;
    const answer = await call("GET", `/api/files/${id}/text`);
    if (version !== shown) return;
    if (answer.error) return void (note.textContent = answer.error);
    const { scrollTop = 0, scrollLeft = 0 } = node.firstElementChild ?? {};
    const view = textView(answer);
    node.replaceChildren(view.node);
    if (isFirst && line) view.select({ start: { line: line - 1 }, end: { line: line - 1 } });
    else Object.assign(view.node, { scrollTop, scrollLeft });
  }
  return { node, below: [note], show, focus: () => node.firstElementChild?.focus() };
}
