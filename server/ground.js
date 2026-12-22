// The reader's own browser style may give every page's body another ground, marked important; nothing a page says can
// win against that. So what an agent says about its body goes to an element of ours inside it, which no such style knows.
const OWN = "agent-body"
const STRUCTURE = /<\/?(?:html|head|body)\b(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi
const OPENING = tag => new RegExp(`<${tag}\\b((?:"[^"]*"|'[^']*'|[^<>"'])*)>`, "i")
const DOCTYPE = /<!doctype[^<>]*>/i
// What a browser puts into the head by itself.
const HEAD = /^(?:\s|<!--[^]*?-->|<(?:meta|link|base)\b[^>]*>|<(title|style)\b[^]*?<\/\1\s*>)*/i
const STYLE = /(<style\b[^<>]*>)([^]*?)(<\/style|$)/gi
const BODY_SELECTOR = /(?<![\w.#:-])body(?![\w-])/gi
const BASE = `<style>html,body{margin:0;height:100%;overflow:hidden}${OWN}{display:block;min-height:100%}</style>`

// Only what stands before a block is a selector.
const renamed = css => css.split(/([{};])/)
    .map((part, index, parts) => parts[index + 1] === "{" ? part.replace(BODY_SELECTOR, OWN) : part).join("")

export function keepGround(text) {
    const [, htmlAttributes = ""] = text.match(OPENING("html")) ?? [], [, bodyAttributes = ""] = text.match(OPENING("body")) ?? []
    const content = text.replace(DOCTYPE, "").replace(STRUCTURE, "")
        .replace(STYLE, (_, start, css, end) => start + renamed(css) + end)
    const [head] = content.match(HEAD)
    return `${text.match(DOCTYPE)?.[0] ?? ""}<html${htmlAttributes}><head>${BASE}${head}</head>`
        + `<body><${OWN}${bodyAttributes}>${content.slice(head.length)}</${OWN}></body></html>`
}
