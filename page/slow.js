import { element } from "/box.js";

const button = (label, act) => {
  const node = element("button", { type: "button", class: "squircle" }, label);
  node.addEventListener("click", act);
  return node;
};

// What stands above a chat whose text isn't there in time. `again` loads the window anew; `anyway` shows the full view as it is.
export function createNotice({ again, anyway }) {
  const words = element("p", {});
  const show = button("Show the full view as it is", anyway);
  const node = element("section", { class: "aside info slow", role: "status", hidden: "" }, words, element("div", { class: "choices" }, button("Try again", again), show));
  return {
    node,
    isShown: () => !node.hidden,
    say(text, canShow) {
      words.textContent = text;
      show.hidden = !canShow;
      node.hidden = false;
    },
    hide: () => (node.hidden = true),
  };
}
