import { element } from "/box.js";

// A button that opens the chat of a job's new session; `before` makes room for it.
export function newChatButton({ newSession }, before) {
  const button = element("button", { class: "squircle" }, "Look at the new session's chat");
  button.addEventListener("click", () => {
    before();
    document.dispatchEvent(new CustomEvent("open-session", { detail: newSession }));
  });
  return button;
}
