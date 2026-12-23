// Runs in the panel's frame before the extension's view: what the editor gives a view, with the page as the way out.
const PAGE = `http://127.0.0.1:${location.port - 1}`
const DARK = matchMedia("(prefers-color-scheme: dark)")
const { view: VIEW, state: STATE, draft: DRAFT } = document.currentScript.dataset
// Where he writes; the view keeps what stands there only in its memory.
const MESSAGE_BOX = '[role="textbox"][aria-label="Message input"]'

// As close to the end counts as standing there, like in the view.
const NEAR_END = 50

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
// The page keeps its simpler view until the conversation stands here: the view shows no more than "Loading" before.
const EMPTY_AFTER_MS = 3000
let asked = null
let isThere = false
function noteText() {
    if (isThere || !document.querySelector("[data-transcript-message]")) return
    isThere = true
    if (place) holdPlace()
    tellPage({ type: "loaded", view: VIEW })
}
// A conversation may have nothing to show.
const noteEmpty = () => {
    if (!isThere) tellPage({ type: "loaded", view: VIEW })
    isThere = true
}
const api = Object.freeze({
    postMessage: message => {
        ready()
        if (message.request?.type === "get_session_request") asked = message.requestId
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

// Where he reads: the first message in sight and how far its top is from the upper edge. Null at the end.
const PLACE_AFTER_MS = 200
const HOLD_MS = 2500
let place = null
let placeTimer = null
let isHeld = false
function findPlace() {
    const log = findLog()
    if (!log || atEnd) return null
    const top = log.getBoundingClientRect().top
    const row = [...log.querySelectorAll("[data-bookmark-uuid]")].find(node => node.getBoundingClientRect().bottom > top + 1)
    return row ? { uuid: row.dataset.bookmarkUuid, from: row.getBoundingClientRect().top - top } : null
}
function notePlace() {
    clearTimeout(placeTimer)
    placeTimer = setTimeout(() => isThere && !isHeld && tellPage({ type: "place", view: VIEW, place: findPlace() }), PLACE_AFTER_MS)
}
// Back to where he read before the window was loaded anew. The view paints its messages bit by bit and changes their heights, so
// the place is held for a while, or until he moves himself.
function holdPlace() {
    const until = performance.now() + HOLD_MS
    isHeld = true
    for (const kind of ["wheel", "keydown", "pointerdown"])
        window.addEventListener(kind, () => (isHeld = false), { capture: true, once: true, passive: true })
    const hold = () => {
        const log = findLog()
        const row = log?.querySelector(`[data-bookmark-uuid="${CSS.escape(place.uuid)}"]`)
        if (row) {
            log.scrollTop += row.getBoundingClientRect().top - log.getBoundingClientRect().top - place.from
            atEnd = false
        }
        if (isHeld && performance.now() < until) return requestAnimationFrame(hold)
        isHeld = false
        notePlace()
    }
    hold()
}

// The view gets messages of the page only, and only their content.
window.addEventListener("message", event => {
    if (!event.isTrusted || event.source !== parent) return
    event.stopImmediatePropagation()
    const { type, view, message, superseded, restore } = event.data
    if (event.origin !== PAGE || view !== VIEW) return
    if (type === "place") {
        place = event.data.place
        if (typeof event.data.typed === "string") takeTyped(event.data.typed)
    }
    if (type !== "panel") return
    if (superseded) return document.querySelector("dialog[open]") || showSuperseded()
    // What came back stands above what he has begun to write since.
    if (restore !== undefined) return watched && fill([restore, draft].filter(Boolean).join("\n\n"))
    window.dispatchEvent(new MessageEvent("message", { data: message }))
    if (asked && message.message?.requestId === asked) setTimeout(noteEmpty, EMPTY_AFTER_MS)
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
// Ctrl+Escape is the editor's shortcut to and from the message box, which names it. The view would take it for Escape and
// stop Claude.
window.addEventListener(
    "keydown",
    event => {
        const shortcut = event.ctrlKey && event.key === "Escape"
        if (shortcut) event.stopImmediatePropagation()
        if (shortcut || event.key === "F6") tellPage({ type: "leave" })
    },
    { capture: true },
)

// The part of the view that scrolls through the conversation; null while there is nothing in it.
function findLog() {
    let node = document.querySelector("[data-transcript-message]")
    while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement
    return node
}
// The view follows new messages as long as it stands at the end, which it learns from scroll events. When its frame changes its
// size, because another chat opens beside it, the text moves and the view would take that for his scrolling. The browser tells
// a new size before it tells the scrolling, so the end is found again in between. A place further up the browser keeps itself.
let atEnd = true
let lastTop = 0
window.addEventListener(
    "scroll",
    ({ target }) => {
        if (target !== findLog()) return
        const isNear = target.scrollHeight - target.scrollTop - target.clientHeight < NEAR_END
        // The view glides down to a new message; only a movement upwards leaves the end.
        if (isNear || target.scrollTop < lastTop) atEnd = isNear
        lastTop = target.scrollTop
        notePlace()
    },
    { capture: true, passive: true },
)
window.addEventListener("resize", () => {
    const log = findLog()
    if (atEnd && log) log.scrollTop = log.scrollHeight
})

let draft = JSON.parse(DRAFT)
let watched = null
const noteDraft = () => {
    const text = watched.innerText.replace(/\n$/, "")
    if (text === draft) return
    draft = text
    tellPage({ type: "draft", view: VIEW, draft })
}
// Words of his that come back into the box; the cursor stands behind them.
function fill(text) {
    const box = document.querySelector(MESSAGE_BOX)
    box.textContent = text
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))
    const toEnd = () => {
        getSelection().selectAllChildren(box)
        getSelection().collapseToEnd()
    }
    if (document.activeElement === box) toEnd()
    else box.addEventListener("focus", toEnd, { once: true })
}
// What he typed last while the service was away: it knows only what stood there before.
function takeTyped(text) {
    if (watched) return fill(text)
    draft = text
    tellPage({ type: "draft", view: VIEW, draft })
}
const draftWatcher = new MutationObserver(noteDraft)
// The view makes a new box now and then; the first one gets what he had typed before the page was loaded anew.
new MutationObserver(() => {
    noteText()
    const box = document.querySelector(MESSAGE_BOX)
    if (!box || box === watched) return
    if (!watched && draft) fill(draft)
    watched = box
    draftWatcher.observe(box, { childList: true, characterData: true, subtree: true })
}).observe(document, { childList: true, subtree: true })
