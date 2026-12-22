import { element, FRAMES } from "/box.js";
import { showAside } from "/asides.js";
import { call } from "/stream.js";

const FOR_THE_SERVICE = ["panel", "frameReady", "state", "draft"];

const panels = new Map();

// The full view of a session in a frame of the other origin. It has no secret: what it says goes through this page.
export function createPanel({ panel, url }, { place, onReady, onLeave }) {
  const frame = element("iframe", { src: url, title: "Conversation", allow: "clipboard-write; microphone", class: "waiting" });
  const asides = element("div", { class: "asides" });
  let sending = Promise.resolve();
  function heard(data) {
    // One after the other, so that they arrive in the order in which the frame sent them.
    if (FOR_THE_SERVICE.includes(data.type)) sending = sending.then(() => call("POST", `/api/panels/${panel}/message`, data));
    if (data.type === "frameReady") onReady();
    if (data.type === "link" && /^https?:\/\//.test(data.url)) window.open(data.url, "_blank", "noopener");
    if (data.type === "leave") onLeave();
  }
  function remove() {
    panels.delete(panel);
    frame.remove();
    asides.remove();
  }
  const answer = (said) => call("POST", `/api/panels/${panel}/tile`, said);
  const self = {
    panel, frame, heard, remove, answer,
    show: () => frame.classList.remove("waiting"),
    receive: (event) => frame.contentWindow.postMessage(event, FRAMES),
    tile: (tile) => showAside(asides, tile, answer),
    clipboard: (text) => navigator.clipboard.writeText(text).then(() => {}, () => showAside(asides, { kind: "copy", text })),
    reveal: () => frame.animate({ opacity: [0.3, 1] }, 600),
    close: () => call("DELETE", `/api/panels/${panel}`),
  };
  place.append(asides, frame);
  panels.set(panel, self);
  return self;
}

export const panelOf = (panel) => panels.get(panel);

addEventListener("message", ({ origin, source, data }) => {
  if (origin === FRAMES) [...panels.values()].find(({ frame }) => frame.contentWindow === source)?.heard(data);
});
