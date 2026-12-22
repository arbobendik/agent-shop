import { element } from "/box.js";
import { linkedPath, wholePath, withPaths } from "/paths.js";

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*(?=\S)[^*\n]+(?<=\S)\*|\[[^\]\n]+\]\([^\s)]+\)|https?:\/\/[^\s<>)\]]+[^\s<>)\].,:;!?])/;

function inline(part) {
  if (part.startsWith("`") && part.length > 2) return element("code", {}, wholePath(part.slice(1, -1)) ?? part.slice(1, -1));
  if (part.startsWith("**") && part.length > 4) return element("strong", {}, ...withPaths(part.slice(2, -2)));
  if (part.startsWith("*") && part.length > 2) return element("em", {}, ...withPaths(part.slice(1, -1)));
  const [, name, url] = part.match(/^\[([^\]]+)\]\((.+)\)$/) ?? [null, part, part];
  if (/^https?:\/\//.test(url)) return element("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, name);
  return (name !== part && linkedPath(name, url)) || part;
}

const paragraph = (text) => element("p", {}, ...text.split(INLINE).flatMap((part) => (INLINE.test(part) ? inline(part) : withPaths(part))));

function block(text) {
  const heading = text.match(/^#{1,6} (.*)$/);
  if (heading) return element("h4", {}, heading[1]);
  return text.startsWith("|") ? element("pre", { class: "squircle" }, ...withPaths(text)) : paragraph(text);
}

// The part of Markdown that matters for reading, made of elements only: what a session writes is never taken as HTML.
export const formatted = (text) => text.split(/^```.*\n([\s\S]*?)(?:^```\s*$|$(?![\s\S]))/m).flatMap((part, index) =>
  index % 2 ? [element("pre", { class: "squircle" }, ...withPaths(part.replace(/\n$/, "")))] : part.split(/\n{2,}|\n(?=#{1,6} )|(?<=^#{1,6} .*)\n|\n(?=\|)(?<!\|\n)|(?<=\|)\n(?!\|)/m).filter((text) => text.trim()).map(block));

const COMMAND = /^\s*<command-(?:name|message|args)>/;
const OUTPUT = /^\s*<(?:local-command-(?:stdout|stderr|caveat)|bash-(?:input|stdout|stderr))>/;
const marked = (text, name) => text.match(new RegExp(`<${name}>([^]*?)</${name}>`))?.[1].trim();

// A command stands in the transcript between marks; shown is what he typed, or what it printed.
export function withoutMarks(text) {
  if (COMMAND.test(text)) return [marked(text, "command-name"), marked(text, "command-args")].filter(Boolean).join(" ");
  return OUTPUT.test(text) ? text.replace(/<\/?(?:local-command|bash)-[a-z]+>/g, "").trim() : text;
}
