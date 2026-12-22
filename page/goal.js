import { element } from "/box.js";

const FOLDER_LINE = /^folder:[ \t]*(\/[^\r\n]*?)[ \t]*(?:\r?\n|$)/i;

// The versions of a job's text that he hasn't approved yet, with what he typed: {all: [{draft, folder, text, changed}], shown}.
// A draft that comes later is a further one and hides none of his. Without a draft he writes it himself.
const versions = new Map();

function versionsOf(session, { id, draft }) {
  if (!versions.has(id)) versions.set(id, { all: [], shown: null });
  const its = versions.get(id);
  if (its.all.some((version) => version.draft === draft)) return its;
  const [line, folder = session.folder] = draft.match(FOLDER_LINE) ?? [""];
  its.shown = { draft, folder, text: draft.slice(line.length), changed: false };
  its.all.push(its.shown);
  return its;
}

const titleOf = ({ draft, changed }) => (draft ? `The text as it came${changed ? ", changed by you" : ""}` : "Your own text");

// The fields for the goal prompt of the new session. Its folder stands in the first line of the text, but isn't part of it.
// `text()` is what he approves; the other versions stand below.
export function goalFields(session, job) {
  const its = versionsOf(session, job);
  const place = element("input", { class: "squircle", spellcheck: "false" });
  const text = element("textarea", { class: "squircle", rows: "16" });
  const title = element("span", {});
  const others = element("div", { class: "goal" });
  function show(version) {
    its.shown = version;
    place.value = version.folder;
    text.value = version.text;
    title.textContent = titleOf(version);
    others.replaceChildren(...its.all.filter((other) => other !== version && other.text.trim()).map((other) => {
      const take = element("button", { type: "button", class: "squircle" }, "Use this one instead");
      take.addEventListener("click", () => show(other));
      return element("details", { open: "" }, element("summary", {}, titleOf(other)), element("blockquote", {}, other.text), take);
    }));
  }
  show(its.shown);
  for (const field of [place, text]) field.addEventListener("input", () => {
    Object.assign(its.shown, { folder: place.value, text: text.value, changed: true });
    title.textContent = titleOf(its.shown);
  });
  return {
    fields: [element("label", {}, "Its folder", place), element("label", {}, title, text), others],
    text: () => text.value.trim() && `folder: ${place.value}\n${text.value}`,
  };
}
