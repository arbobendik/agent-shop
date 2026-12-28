import { element } from "/box.js";

// Every button of a line has its place from the beginning and is only shown or not, so that none takes the place of another.
const PLACES = ["again", "stop", "close"];

// A line about something under way: {text, failures: [{name, text}], buttons: {again|stop|close: {words, press}}}. press() answers
// what went wrong, if anything. The failures stand above it, so that the buttons stay where they are when one more comes.
export function createLine(id) {
  let presses = {};
  const text = element("p", {});
  const failures = element("ul", { class: "failures" });
  const problem = element("p", { class: "stopped", role: "alert" });
  const buttons = PLACES.map((name) => {
    const button = element("button", { class: "squircle", "data-name": name });
    button.addEventListener("click", async () => (problem.textContent = (await presses[name].press()) ?? ""));
    return button;
  });
  const node = element("li", { "data-id": id }, failures, text, ...buttons, problem);
  return {
    node,
    update(next) {
      presses = next.buttons;
      if (text.textContent !== next.text) text.textContent = next.text;
      failures.replaceChildren(...next.failures.map(({ name, text: why }) => element("li", {}, element("b", {}, name), `: ${why}`)));
      failures.hidden = !next.failures.length;
      PLACES.forEach((name, place) => {
        buttons[place].hidden = !presses[name];
        buttons[place].textContent = presses[name]?.words ?? "";
      });
    },
  };
}
