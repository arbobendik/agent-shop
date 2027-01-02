import { element, framesOf } from "/box.js";
import { sizeOf } from "/dialog.js";
import { pdfView } from "/pdf.js";
import { pictureView } from "/picture.js";
import { call } from "/stream.js";
import { openedTextView } from "/whole-text.js";

// Where a file really lies. Beside the name of its tile there is room for it in a wide one only.
export const placeLine = () => element("p", { class: "note place" });
export function showPlace(line, { real, path }) {
  const isElsewhere = Boolean(real) && real !== path;
  line.textContent = isElsewhere ? `Its true place: ${real}` : path;
  line.classList.toggle("elsewhere", isElsewhere);
}

// None of the kinds below: what it is, and nothing of its content.
function plainView(name, button) {
  const facts = element("p", {});
  let place = "";
  const said = element("p", { role: "status" });
  const copy = button("Copy its path", () => navigator.clipboard.writeText(place).then(() => (said.textContent = "Copied"), () => (said.textContent = "The browser doesn't allow copying")));
  function show({ error, size, real, path }) {
    facts.textContent = error ?? `${sizeOf(size)}. A file of this kind or size isn't shown here.`;
    place = real ?? path;
  }
  return { node: element("div", { class: "plain", tabindex: "0" }, element("h3", {}, name), facts, copy, said), below: [], show };
}
const VIEWS = { "application/pdf": pdfView, "text/plain": openedTextView, undefined: plainView };

// A file that the service looks after. `show` gets what the service tells of it, first of all what kind it is.
export function openedView({ title, line }, edit, button) {
  const node = element("div", { class: "opened" });
  const lines = element("div", { class: "lines" });
  const place = placeLine();
  const trouble = element("p", { class: "note", role: "status" });
  let view = null;
  let id = null;
  let version = null;
  let kind = null;
  // On his desktop, only by these buttons; the service looks anew whether the file is still what he sees, and one to be opened.
  const open = async (more) => (trouble.textContent = (await call("POST", `/api/files/${id}/open`, { version, ...more })).error ?? "");
  const program = button("", () => open({}));
  const editor = button("Open in VSCodium", () => open({ editor: true, line }));
  program.hidden = editor.hidden = true;
  function show(told) {
    id = told.id;
    version = told.version;
    program.hidden = !told.program;
    program.textContent = `Open in ${told.program}`;
    editor.hidden = !told.edits;
    showPlace(place, told);
    if (!view || (!told.error && told.kind !== kind)) {
      kind = told.kind;
      view = (VIEWS[kind] ?? pictureView)(title, button, line);
      node.replaceChildren(view.node);
      lines.replaceChildren(...view.below);
    }
    view.show({ ...told, url: `${framesOf(told)}/file/${id}?${told.version}` });
  }
  return { node, below: [place, lines, trouble, program, editor], show, focus: () => (view?.focus ?? (() => view?.node.focus()))() };
}
