import { element, FRAMES } from "/box.js";
import { showAside } from "/asides.js";
import { call } from "/stream.js";

// A frame says "loaded" when its conversation stands there.
const FOR_THE_SERVICE = ["panel", "frameReady", "state", "draft"];

const panels = new Map();
// Where he reads in each chat, for its next window; also over a reload of the page and in another panel.
const placeOf = (chat) => `place ${chat}`;

// chat(): the name under which the page knows the chat.
// The full view of a session in a frame of the other origin. It has no secret: what it says goes through this page.
export function createPanel({ panel, url }, { chat, place, onReady, onLoaded, onLost, onLeave }) {
  const frame = element("iframe", { src: url, title: "Conversation", allow: "clipboard-write; microphone", class: "waiting" });
  const asides = element("div", { class: "asides" });
  let sending = Promise.resolve();
  let receiving = Promise.resolve();
  let view = null;
  function heard(data) {
    // One after the other, so that they arrive in the order in which the frame sent them.
    if (FOR_THE_SERVICE.includes(data.type)) sending = sending.then(() => call("POST", `/api/panels/${panel}/message`, data));
    view = data.view ?? view;
    if (data.type === "frameReady") {
      const place = JSON.parse(sessionStorage.getItem(placeOf(chat())));
      frame.contentWindow.postMessage({ type: "place", view, place }, FRAMES);
      onReady();
    }
    if (data.type === "place") sessionStorage.setItem(placeOf(chat()), JSON.stringify(data.place));
    if (data.type === "loaded") onLoaded();
    if (data.type === "link" && /^https?:\/\//.test(data.url)) window.open(data.url, "_blank", "noopener");
    if (data.type === "leave") onLeave();
  }
  function remove() {
    if (panels.get(panel) === self) panels.delete(panel);
    frame.remove();
    asides.remove();
  }
  // One after the other here, too. What is too big for the stream is fetched, by the page with this view only.
  async function pass(event) {
    if (event.parcel && event.view !== view) return;
    const whole = event.parcel ? await call("GET", `/api/parcels/${event.parcel}`) : event;
    if (panels.get(panel) !== self) return;
    if (whole.error) return onLost();
    frame.contentWindow.postMessage(whole, FRAMES);
  }
  const answer = (said) => call("POST", `/api/panels/${panel}/tile`, said);
  const self = {
    panel, url, frame, heard, isThere: false, remove, answer,
    show: () => frame.classList.remove("waiting"),
    receive: (event) => (receiving = receiving.then(() => pass(event))),
    tile: (tile) => showAside(asides, tile, answer),
    clipboard: (text) => navigator.clipboard.writeText(text).then(() => {}, () => showAside(asides, { kind: "copy", text })),
    reveal: () => frame.animate({ opacity: [0.3, 1] }, 600),
    close() {
      sessionStorage.removeItem(placeOf(chat()));
      return call("DELETE", `/api/panels/${panel}`);
    },
  };
  place.append(asides, frame);
  panels.set(panel, self);
  return self;
}

export const panelOf = (panel) => panels.get(panel);

addEventListener("message", ({ origin, source, data }) => {
  if (origin === FRAMES) [...panels.values()].find(({ frame }) => frame.contentWindow === source)?.heard(data);
});
