import { element } from "/box.js";
import { linkedPath, pathFinder, wholePath } from "/paths.js";

// No sign that begins one of these may stand inside of it: otherwise a text of nothing but beginnings takes minutes.
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*(?=\S)[^*\n]+(?<=\S)\*|\[[^[\]\n]+\]\([^\s)[]+\)|https?:\/\/[^\s<>)\]]+[^\s<>)\].,:;!?])/;

function inline(part, withPaths) {
  if (part.startsWith("`") && part.length > 2) return element("code", {}, wholePath(part.slice(1, -1)) ?? part.slice(1, -1));
  if (part.startsWith("**") && part.length > 4) return element("strong", {}, ...withPaths(part.slice(2, -2)));
  if (part.startsWith("*") && part.length > 2) return element("em", {}, ...withPaths(part.slice(1, -1)));
  const [, name, url] = part.match(/^\[([^\]]+)\]\((.+)\)$/) ?? [null, part, part];
  if (/^https?:\/\//.test(url)) return element("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, name);
  return (name !== part && linkedPath(name, url)) || part;
}

const paragraph = (text, withPaths) => element("p", {}, ...text.split(INLINE).flatMap((part) => (INLINE.test(part) ? inline(part, withPaths) : withPaths(part))));

function block(text, withPaths) {
  const heading = text.match(/^#{1,6} (.*)$/);
  if (heading) return element("h4", {}, heading[1]);
  return text.startsWith("|") ? element("pre", { class: "squircle" }, ...withPaths(text)) : paragraph(text, withPaths);
}

// The part of Markdown that matters for reading, made of elements only: what a session writes is never taken as HTML.
export function formatted(text) {
  const withPaths = pathFinder();
  return text.split(/^```.*\n([\s\S]*?)(?:^```\s*$|$(?![\s\S]))/m).flatMap((part, index) =>
    index % 2 ? [element("pre", { class: "squircle" }, ...withPaths(part.replace(/\n$/, "")))] : part.split(/\n{2,}|\n(?=#{1,6} )|\n(?<=^#{1,6} .*\n)|\n(?=\|)(?<!\|\n)|(?<=\|)\n(?!\|)/m).filter((text) => text.trim()).map((text) => block(text, withPaths)));
}

const COMMAND = /^\s*<command-(?:name|message|args)>/;
const OUTPUT = /^\s*<(?:local-command-(?:stdout|stderr|caveat)|bash-(?:input|stdout|stderr))>/;
function marked(text, name) {
  const from = text.indexOf(`<${name}>`);
  const end = from < 0 ? -1 : text.indexOf(`</${name}>`, from);
  return end < 0 ? undefined : text.slice(from + name.length + 2, end).trim();
}

// A command stands in the transcript between marks; shown is what he typed, or what it printed.
export function withoutMarks(text) {
  if (COMMAND.test(text)) return [marked(text, "command-name"), marked(text, "command-args")].filter(Boolean).join(" ");
  return OUTPUT.test(text) ? text.replace(/<\/?(?:local-command|bash)-[a-z]+>/g, "").trim() : text;
}
