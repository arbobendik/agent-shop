import { keepAim } from "/aim.js";
import { element } from "/box.js";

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
  const node = element("dialog", { class: "squircle", "aria-label": title, ...(job && { "data-job": job.id, "data-needs": job.needs }) }, heading, content, trouble, element("footer", {}, cancel, go));
  let isReady = false;
  let isActing = false;
  const showGo = () => (go.disabled = !isReady || isActing);
  const setReady = (is) => {
    isReady = is;
    showGo();
  };
  cancel.addEventListener("click", () => node.close());
  go.addEventListener("click", async () => {
    isActing = true;
    showGo();
    trouble.textContent = "";
    const problem = await act();
    if (!problem) return keepAim(() => node.close());
    keepAim(() => (trouble.textContent = problem));
    isActing = false;
    showGo();
  });
  node.addEventListener("close", () => node.remove());
  document.body.append(node);
  keepAim(() => node.showModal());
  return {
    // Fills the dialog; only now the coloured button can be pressed.
    fill(...parts) {
      keepAim(() => content.replaceChildren(...parts));
      setReady(true);
    },
    // The two halves of it.
    show: (...parts) => keepAim(() => content.replaceChildren(...parts)),
    ready: () => setReady(true),
    // Another choice inside: what the coloured button says and how it looks, and the title and whether it can be pressed if that changes, too.
    offer({ doIt: label, tone: next, title: name = title, can = null }) {
      heading.textContent = name;
      node.setAttribute("aria-label", name);
      go.textContent = label;
      go.className = `squircle ${next}`;
      if (can !== null) setReady(can);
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
