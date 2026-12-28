import { keepAim } from "/aim.js";
import { element } from "/box.js";

const DOUBLE_CLICK_MS = 500;

export const sizeOf = (bytes) => {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  if (bytes === 1) return "1 byte";
  const step = bytes < 1000 ? 0 : Math.floor(Math.log10(bytes) / 3);
  return `${(bytes / 1000 ** step).toFixed(step ? 1 : 0)} ${units[step]}`;
};

// A question in the middle of the page. The browser keeps the focus inside and lets Escape cancel. Cancel has the focus
// at the start and nothing here is a form, so Enter never does what the coloured button does.
// job: whose question this is.
export function openDialog(title, doIt, act, { tone = "dangerous", leave = "Cancel", job = null } = {}) {
  const content = element("div", { class: "content", tabindex: "-1" });
  const trouble = element("p", { class: "stopped", role: "alert" });
  const cancel = element("button", { class: "squircle", autofocus: "" }, leave);
  const go = element("button", { class: `squircle ${tone}`, disabled: "" }, doIt);
  const heading = element("h2", {}, title);
  // The second click of a double click on the button that opened this: it presses nothing here and takes the focus from nobody.
  const openedAt = performance.now();
  const isTooEarly = () => performance.now() - openedAt < DOUBLE_CLICK_MS;
  const node = element("dialog", { class: "squircle", "aria-label": title, ...(job && { "data-job": job.id, "data-needs": job.needs }) }, heading, content, trouble, element("footer", {}, cancel, go));
  cancel.addEventListener("click", () => node.close());
  go.addEventListener("click", async () => {
    if (isTooEarly()) return;
    go.disabled = true;
    trouble.textContent = "";
    const problem = await act();
    if (!problem) return node.close();
    trouble.textContent = problem;
    go.disabled = false;
  });
  node.addEventListener("mousedown", (event) => isTooEarly() && event.preventDefault());
  node.addEventListener("close", () => node.remove());
  document.body.append(node);
  keepAim(() => node.showModal());
  return {
    // Fills the dialog; only now the coloured button can be pressed.
    fill(...parts) {
      keepAim(() => content.replaceChildren(...parts));
      go.disabled = false;
    },
    // The two halves of it.
    show: (...parts) => content.replaceChildren(...parts),
    ready: () => (go.disabled = false),
    // Another choice inside: what the coloured button says and how it looks, and the title if it changes, too.
    offer({ doIt: label, tone: next, title: name = title }) {
      heading.textContent = name;
      node.setAttribute("aria-label", name);
      go.textContent = label;
      go.className = `squircle ${next}`;
    },
    fail: (text) => keepAim(() => (trouble.textContent = text)),
    close: () => node.close(),
  };
}

// Several ways to go on, one of them chosen: {key: {label, doIt, tone}}, the first at the start. `changed(key)` hears of
// every other choice.
export function waysToGoOn(ways, changed) {
  let way = Object.keys(ways)[0];
  const choices = Object.entries(ways).map(([key, { label }]) => {
    const input = element("input", { type: "radio", name: "way", ...(key === way && { checked: "" }) });
    input.addEventListener("change", () => {
      way = key;
      changed(key);
    });
    return element("label", { class: "choice squircle" }, input, element("span", {}, label));
  });
  return { node: element("div", { class: "ways", role: "radiogroup", "aria-label": "What now?" }, ...choices), chosen: () => way };
}

// A job goes on or asks something else now: its question here is no more.
export function closeAnswered({ id, needs }) {
  const node = document.querySelector(`dialog[data-job="${id}"]`);
  if (node && node.dataset.needs !== needs) keepAim(() => node.close());
}
