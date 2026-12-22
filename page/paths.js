import { element } from "/box.js";

// A way through folders to a name with an ending, whole or from the folder of the session on, perhaps with a line. Not a part of an address.
const PLACE = /(?<![\p{L}\p{N}_/.:@~%+-])(?!-)((?:~|\.{1,2})?\/?(?:[\p{L}\p{N}_.@+=%-]+\/)+[\p{L}\p{N}_.@+=%-]*\.\p{L}[\p{L}\p{N}]{0,7})(?::(\d+))?(?![\p{L}\p{N}_/])/gu;
// In a code mark a name alone is enough, if its ending is one of a file.
const NAME = /^[^/\s]+\.(?:png|jpe?g|gif|webp|avif|svg|pdf|md|txt|log|csv|json|jsonl|toml|ya?ml|ini|xml|html|css|m?js|tsx?|jsx|py|sh|rs|go|c|h|cc|cpp|hpp|cu|cuh|java|kt|rb|lua|sql|diff|patch|zip|gz|npz|npy|exr|hdr|blend)$/i;
const WAY = /^(?:~|\.{1,2})?\/?(?:[^\s/:]+\/)+[^\s/:]+\.\p{L}[\p{L}\p{N}]{0,7}$/u;
const LINE = /(?::(\d+)(?::\d+|-\d+)?|#L(\d+)(?:-L?\d+)?)$/;

// No button: it has to break within a line, as the words around it do.
export function pathLink(words, path, line = "") {
  return element("span", { role: "link", tabindex: "0", class: "path", title: path, "data-path": path, "data-line": line }, words);
}

// What stands in a code mark or a result as a whole: a link when it is a path, else null.
export function wholePath(text) {
  const [end, line, other] = text.match(LINE) ?? [""];
  const path = text.slice(0, text.length - end.length);
  return NAME.test(path) || WAY.test(path) ? pathLink(text, path, line ?? other) : null;
}

// The aim of a link that isn't an address.
export function linkedPath(words, aim) {
  const [end, line, other] = aim.match(LINE) ?? [""];
  const path = aim.slice(0, aim.length - end.length).replace(/^file:\/\//, "").replaceAll("%20", " ");
  return !/[/.]/.test(path) || /^(?:#|\w[\w+.-]*:)/.test(path) ? null : pathLink(words, path, line ?? other);
}

// A text with its paths as links.
export function withPaths(text) {
  const parts = [];
  let from = 0;
  for (const { index, 0: whole, 1: path, 2: line } of text.matchAll(PLACE)) {
    parts.push(text.slice(from, index), pathLink(whole, path, line));
    from = index + whole.length;
  }
  return [...parts, text.slice(from)].filter(Boolean);
}
