import { element } from "/box.js";

const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i;

// What he changed in a text and hasn't approved yet, by job.
const edited = new Map();

// The fields for the goal prompt of the new session. Its folder stands in the first line of the text, but isn't part of it.
// `text()` is what he approves.
export function goalFields(session, { id, draft }) {
  const [line, folder = session.folder] = draft.match(FOLDER_LINE) ?? [""];
  const start = edited.get(id) ?? { folder, text: draft.slice(line.length) };
  const place = element("input", { class: "squircle", value: start.folder, spellcheck: "false" });
  const text = element("textarea", { class: "squircle", rows: "16" });
  text.value = start.text;
  for (const field of [place, text]) field.addEventListener("input", () => edited.set(id, { folder: place.value, text: text.value }));
  return {
    fields: [element("label", {}, "Its folder", place), element("label", {}, "The text", text)],
    text: () => text.value.trim() && `folder: ${place.value}\n${text.value}`,
  };
}
