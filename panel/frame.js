// Runs in the panel's frame before the extension's view: what the editor gives a view, with the page as the way out.
const PAGE = `http://127.0.0.1:${location.port - 1}`
const DARK = matchMedia("(prefers-color-scheme: dark)")
const { view: VIEW, state: STATE } = document.currentScript.dataset

const tellPage = message => parent.postMessage(message, PAGE)

const showTheme = () => {
    document.body.classList.toggle("vscode-dark", DARK.matches)
    document.body.classList.toggle("vscode-light", !DARK.matches)
    document.body.dataset.vscodeThemeKind = DARK.matches ? "vscode-dark" : "vscode-light"
}
showTheme()
DARK.addEventListener("change", showTheme)

let state = JSON.parse(STATE) ?? undefined
let listens = false
// The view listens when it speaks for the first time, or at the latest when all is loaded.
const ready = () => {
    if (!listens) tellPage({ type: "frameReady", view: VIEW })
    listens = true
}
const api = Object.freeze({
    postMessage: message => {
        ready()
        tellPage({ type: "panel", view: VIEW, message })
    },
    getState: () => state,
    setState: next => {
        state = next
        tellPage({ type: "state", view: VIEW, state })
        return next
    },
})
window.acquireVsCodeApi = () => api
window.addEventListener("load", ready)

function showSuperseded() {
    const notice = document.createElement("dialog")
    const again = document.createElement("button")
    again.textContent = "Use it here"
    again.addEventListener("click", () => location.reload())
    notice.append("This chat is shown in another window now. ", again)
    document.body.append(notice)
    notice.showModal()
}

// The view gets messages of the page only, and only their content.
window.addEventListener("message", event => {
    if (!event.isTrusted || event.source !== parent) return
    event.stopImmediatePropagation()
    const { type, view, message, superseded } = event.data
    if (event.origin !== PAGE || type !== "panel" || view !== VIEW) return
    if (superseded) return document.querySelector("dialog[open]") || showSuperseded()
    window.dispatchEvent(new MessageEvent("message", { data: message }))
})

const linkOf = event => event.composedPath().find(node => node.tagName?.toLowerCase() === "a" && node.href)
window.addEventListener("click", event => {
    const link = event.isTrusted && linkOf(event)
    if (!link) return
    event.preventDefault()
    if (link.hash && link.getAttribute("href") === link.hash)
        document.getElementById(decodeURIComponent(link.hash.slice(1)))?.scrollIntoView()
    else tellPage({ type: "link", url: link.href.baseVal ?? link.href })
})
window.addEventListener("auxclick", event => {
    if (event.button === 1 && linkOf(event)) event.preventDefault()
})
window.addEventListener("keydown", event => {
    if (event.key === "F6") tellPage({ type: "leave" })
})
