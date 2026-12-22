import { element } from "/box.js";

// A session's text can be made to hold the page up. So every text is read once from front to back: first into runs of signs that
// a path can have, then each run on its own. And in one message no more than this many paths become links.
const MOST_LINKS = 500;
const RUN = /[\p{L}\p{N}_.@+=%~:/-]+/gu;
const ENDING = /^\p{L}[\p{L}\p{N}]{0,7}$/u;
// In a code mark a name alone is enough, if its ending is one of a file.
const ENDINGS = new Set(("png jpg jpeg gif webp avif svg pdf md txt log csv json jsonl toml yaml yml ini xml html css js mjs ts tsx jsx py sh rs go c h cc cpp hpp "
  + "cu cuh java kt rb lua sql diff patch zip gz npz npy exr hdr blend").split(" "));
const LINE = /(?::(\d{1,9})(?::\d{1,9}|-\d{1,9})?|#L(\d{1,9})(?:-L?\d{1,9})?)$/;
const LONGEST_LINE = 40;

// No button: it has to break within a line, as the words around it do.
export function pathLink(words, path, line = "") {
  return element("span", { role: "link", tabindex: "0", class: "path", title: path, "data-path": path, "data-line": line }, words);
}

function apart(text) {
  const [end, line, other] = text.slice(-LONGEST_LINE).match(LINE) ?? [""];
  return { path: text.slice(0, text.length - end.length), line: line ?? other };
}
const ending = (path) => path.slice(path.lastIndexOf("/") + 1).split(".").slice(1).at(-1) ?? "";
// ~name is somebody else's home folder, which nobody looks up here; a path with a control sign in it is none.
const isAsked = (path) => !(path.startsWith("~") && !path.startsWith("~/")) && !/\p{Cc}/u.test(path);
// A way through folders to a name with an ending, whole or from the folder of the session on.
const isWay = (path) => path.includes("/") && !path.includes("//") && !path.includes(":") && !/\s/.test(path) && ENDING.test(ending(path)) && isAsked(path);

// What stands in a code mark or a result as a whole: a link when it is a path, else null.
export function wholePath(text) {
  const { path, line } = apart(text);
  const isName = !/[/\s]/.test(path) && path.lastIndexOf(".") > 0 && ENDINGS.has(ending(path).toLowerCase()) && isAsked(path);
  return isName || isWay(path) ? pathLink(text, path, line) : null;
}

// The aim of a link that isn't an address.
export function linkedPath(words, aim) {
  const { path: its, line } = apart(aim);
  const path = its.replace(/^file:\/\/(?=\/)/, "").replaceAll("%20", " ");
  return !/[/.]/.test(path) || /^(?:#|\w[\w+.-]*:)/.test(path) || !isAsked(path) ? null : pathLink(words, path, line);
}

// Where in a run its path begins: after an option or a name that is given one (--out=/tmp/x.png), after @ or +.
function beginning(run) {
  const given = Math.max(...["=/", "=~/", "=./", "=../"].map((sign) => run.lastIndexOf(sign)));
  if (given >= 0) return given + 1;
  if (run.startsWith("-")) return run.indexOf("=") + 1 || run.length;
  return /^[@+]/.test(run) ? 1 : 0;
}

// One for each message: turns a text into its parts, with the paths as links.
export function pathFinder() {
  let left = MOST_LINKS;
  return (text) => {
    const parts = [];
    let from = 0;
    for (const { index, 0: run } of text.matchAll(RUN)) {
      if (!left) break;
      const start = beginning(run);
      const words = run.slice(start).replace(/[.:]{1,9}$/, "");
      const { path, line } = apart(words);
      if (!isWay(path)) continue;
      left--;
      parts.push(text.slice(from, index + start), pathLink(words, path, line));
      from = index + start + words.length;
    }
    return [...parts, text.slice(from)].filter(Boolean);
  };
}
