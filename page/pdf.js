import { element } from "/box.js";
import { sizeOf } from "/dialog.js";

// A link in a PDF would take this whole page away. Only a frame without that right stops it, and only the viewer of
// Firefox works in such a frame.
const RIGHTS = "allow-scripts";
const CAN_SHOW = navigator.pdfViewerEnabled && navigator.userAgent.includes("Firefox/");
const NOT_HERE = navigator.pdfViewerEnabled
  ? "Only Firefox can show a PDF here: in this browser a link in it could take the whole page away."
  : "The PDF viewer of this browser is switched off.";

const TORN = "The end of this PDF is missing: the file is damaged or not finished.";

// A PDF in the browser's own viewer. Nobody outside can know at which page it stands, so a new version waits for his click.
export function pdfView(name, button) {
  const node = element("div", { class: "pdf", tabindex: "0" });
  const note = element("p", { class: "note", role: "status" });
  const link = element("p", { class: "note" });
  const facts = element("p", { class: "size" });
  const renew = button("Show the new version", () => load(told));
  renew.hidden = true;
  let told = {};
  let shown = null;

  function load(file) {
    shown = file;
    facts.textContent = `${sizeOf(file.size)}, a click on a link in it does nothing`;
    // A new frame, so that the browser's way back doesn't lead through the versions.
    node.replaceChildren(element("iframe", { src: file.url, title: name, sandbox: RIGHTS }));
    say();
  }
  function say() {
    renew.hidden = !shown || Boolean(told.error) || told.version === shown.version;
    const news = renew.hidden ? "" : "There is a new version of this file.";
    note.textContent = told.error ?? (CAN_SHOW ? news || (shown.isTorn ? TORN : "") : NOT_HERE);
  }
  function show(file) {
    told = file;
    link.textContent = file.real && file.real !== file.path ? `A link to ${file.real}` : "";
    // In a torn one there is nothing that he could be reading.
    const waits = shown && !shown.isTorn;
    if (CAN_SHOW && !file.error && !waits && file.version !== shown?.version) load(file);
    else say();
  }
  return { node, below: [note, renew, link, facts], show };
}
