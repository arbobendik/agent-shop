import { edged, element } from "/box.js";
import { openDialog } from "/dialog.js";
import { call } from "/stream.js";

const ROWS = 14;
const EDGE = 8;

// A menu at this point of the page: {label: what it does}. It closes with Escape, with a click elsewhere and with Tab. The
// browser's own closing would take the right button's release, which follows in Firefox on Linux, for a click elsewhere.
export function openMenu(label, choices, x, y) {
  const before = document.activeElement;
  const open = new AbortController();
  const remove = () => {
    open.abort();
    node.remove();
  };
  const close = () => {
    remove();
    before.focus({ preventScroll: true });
  };
  const items = Object.entries(choices).map(([text, act]) => {
    const item = element("button", { class: "squircle", role: "menuitem", tabindex: "-1" }, text);
    item.addEventListener("click", () => {
      close();
      act();
    });
    return item;
  });
  const node = element("div", { class: "menu squircle", role: "menu", popover: "manual", "aria-label": label }, ...items);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    items.at((items.indexOf(document.activeElement) + step) % items.length).focus();
  });
  addEventListener("pointerdown", ({ target }) => !node.contains(target) && remove(), { capture: true, signal: open.signal });
  document.body.append(node);
  node.showPopover();
  node.style.left = `${Math.min(x, innerWidth - node.offsetWidth - EDGE)}px`;
  node.style.top = `${Math.min(y, innerHeight - node.offsetHeight - EDGE)}px`;
  items[0].focus();
}

export function chooseManager(session, others) {
  const list = element("select", { size: ROWS, "aria-label": "Manager" }, element("option", { value: "" }, "No manager"),
    ...others.map(({ id, name, title }) => element("option", { value: id }, title ? `${name}: ${title}` : name)));
  list.value = session.manager ?? "";
  const dialog = openDialog(`Who manages ${session.name}?`, "Set", async () => (await call("POST", `/api/sessions/${session.id}/parent`, { manager: list.value || null })).error, { tone: "calm" });
  dialog.fill(element("p", {}, "What you choose here holds, whatever the team files say."), edged(list));
  list.focus();
}
