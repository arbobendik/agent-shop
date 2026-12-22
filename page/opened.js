import { element, FRAMES } from "/box.js";
import { sizeOf } from "/dialog.js";
import { pdfView } from "/pdf.js";
import { pictureView } from "/picture.js";
import { call } from "/stream.js";

// Neither a text nor a picture nor a PDF: what it is, and nothing of its content.
function plainView(name, button) {
  const facts = element("p", {});
  const place = element("p", { class: "place" });
  const said = element("p", { role: "status" });
  const copy = button("Copy its path", () => navigator.clipboard.writeText(place.textContent).then(() => (said.textContent = "Copied"), () => (said.textContent = "The browser doesn't allow copying")));
  function show({ error, size, real, path }) {
    facts.textContent = error ?? `${sizeOf(size)}. A file of this kind or size isn't shown here.`;
    place.textContent = real ?? path;
  }
  return { node: element("div", { class: "plain", tabindex: "0" }, element("h3", {}, name), facts, place, copy, said), below: [], show };
}
const viewFor = (kind) => (kind === "application/pdf" ? pdfView : kind ? pictureView : plainView);

// A file that the service looks after. `show` gets what the service tells of it; the first time decides how it is shown.
export function openedView({ title }, edit, button) {
  const node = element("div", { class: "opened" });
  const lines = element("div", { class: "lines" });
  const trouble = element("p", { class: "note", role: "status" });
  let view = null;
  let id = null;
  let version = null;
  // On his desktop, only by this button; the service looks anew whether the file is one to be opened.
  const program = button("", async () => (trouble.textContent = (await call("POST", `/api/files/${id}/open`, { version })).error ?? ""));
  program.hidden = true;
  function show(told) {
    id = told.id;
    version = told.version;
    program.hidden = !told.program;
    program.textContent = `Open in ${told.program}`;
    if (!view) {
      view = viewFor(told.kind)(title, button);
      node.replaceChildren(view.node);
      lines.replaceChildren(...view.below);
    }
    view.show({ ...told, url: `${FRAMES}/file/${id}?${told.version}` });
  }
  return { node, below: [lines, trouble, program], show, focus: () => view?.node.focus() };
}
