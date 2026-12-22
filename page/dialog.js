import { element } from "/box.js";

export const sizeOf = (bytes) => {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  const step = bytes < 1000 ? 0 : Math.floor(Math.log10(bytes) / 3);
  return `${(bytes / 1000 ** step).toFixed(step ? 1 : 0)} ${units[step]}`;
};

// A question in the middle of the page. The browser keeps the focus inside and lets Escape cancel. Cancel has the focus
// at the start and nothing here is a form, so Enter never does what the coloured button does.
export function openDialog(title, doIt, act, { tone = "dangerous", leave = "Cancel" } = {}) {
  const content = element("div", { class: "content", tabindex: "-1" });
  const trouble = element("p", { class: "stopped", role: "alert" });
  const cancel = element("button", { class: "squircle", autofocus: "" }, leave);
  const go = element("button", { class: `squircle ${tone}`, disabled: "" }, doIt);
  const node = element("dialog", { class: "squircle", "aria-label": title }, element("h2", {}, title), content, trouble, element("footer", {}, cancel, go));
  cancel.addEventListener("click", () => node.close());
  go.addEventListener("click", async () => {
    go.disabled = true;
    trouble.textContent = "";
    const problem = await act();
    if (!problem) return node.close();
    trouble.textContent = problem;
    go.disabled = false;
  });
  node.addEventListener("close", () => node.remove());
  document.body.append(node);
  node.showModal();
  return {
    // Fills the dialog; only now the coloured button can be pressed.
    fill(...parts) {
      content.replaceChildren(...parts);
      go.disabled = false;
    },
    fail: (text) => (trouble.textContent = text),
  };
}
