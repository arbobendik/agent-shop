import { edged, element } from "/box.js";

const NOTICE_MS = 12_000;

const button = (label, act) => {
  const node = element("button", { type: "button", class: "squircle" }, label);
  node.addEventListener("click", act);
  return node;
};

// What an editor would show beside a conversation: messages, questions, a link or a command. Each stands above the chat.
const KINDS = {
  notice(node) {
    setTimeout(() => node.remove(), NOTICE_MS);
    return [];
  },
  question(node, { id, choices = [], input, pick, value = "", placeHolder = "" }, answer) {
    const reply = (value) => {
      node.remove();
      answer({ id, action: "answer", value });
    };
    if (!input) return [element("div", { class: pick ? "pick" : "choices" }, ...choices.map((choice) => button(choice, () => reply(choice))), button("Dismiss", () => reply(null)))];
    const field = element("input", { value, placeholder: placeHolder, "aria-label": placeHolder || "Answer" });
    const form = element("form", {}, edged(field), element("button", { class: "squircle" }, "Answer"), button("Dismiss", () => reply(null)));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      reply(field.value);
    });
    return [form];
  },
  terminal: (node, { id, folder, command }, answer) => [element("pre", {}, `${folder}\n${command}`), button("Open in Konsole", () => {
    node.remove();
    answer({ id, action: "run" });
  })],
  save: (node, { id, name, text }, answer) => [button(`Save ${name}`, () => {
    const url = URL.createObjectURL(new Blob([text]));
    element("a", { href: url, download: name }).click();
    URL.revokeObjectURL(url);
    node.remove();
    answer({ id, action: "close" });
  })],
  link: (node, { url }) => (/^https?:\/\//.test(url) ? [element("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url)] : [url]),
  copy: (node, { text }) => [element("pre", {}, text), button("Copy", () => navigator.clipboard.writeText(text).then(() => node.remove(), () => {}))],
};
const TITLES = { save: "This wants to save a file", terminal: "This wants a terminal", link: "This wants to open a page", copy: "For the clipboard" };

export function showAside(place, tile, answer) {
  // The same one comes again when a view is loaded anew; one answered in another window goes.
  const before = tile.id && [...place.children].find(({ dataset }) => dataset.id === tile.id);
  if (tile.kind === "close") before?.remove();
  if (!KINDS[tile.kind]) return;
  const words = [TITLES[tile.kind] ?? tile.text, tile.detail].filter(Boolean);
  const node = element("section", { class: `aside ${tile.severity ?? "info"}`, role: tile.kind === "notice" ? "status" : "alertdialog", "aria-label": words[0], "data-id": tile.id ?? "" },
    ...words.map((text) => element("p", {}, text)));
  node.append(...KINDS[tile.kind](node, tile, answer));
  if (before) before.replaceWith(node);
  else place.append(node);
}
