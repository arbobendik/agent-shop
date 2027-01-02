import { element, framesOf } from "/box.js";
import { showAside } from "/asides.js";
import { call } from "/stream.js";
import { sendTogether } from "/together.js";

// A frame says "loaded" when its conversation stands there.
const FOR_THE_SERVICE = ["panel", "frameReady", "state", "draft"];

const panels = new Map();
// Where he reads in each chat, for its next window; also over a reload of the page and in another panel.
const placeOf = (chat) => `place ${chat}`;
// A frame that loads says so at once; one whose page or script didn't come never does.
const SPEAKS_WITHIN_MS = 2000;
// What he has typed there and the service hasn't got yet, because it is away for an update: also for the next window.
const typedOf = (chat) => `typed ${chat}`;

// The words of a message of his that the view sends, or null.
function hisWords({ type, message }) {
  if (type !== "panel" || message.type !== "io_message" || message.message.type !== "user") return null;
  const { content } = message.message.message;
  return typeof content === "string" ? content : content.map(({ text }) => text).filter(Boolean).join("\n");
}

// chat(): the name under which the page knows the chat.
// The full view of a session in a frame of the other origin. It has no secret: what it says goes through this page.
export function createPanel({ panel, url }, { chat, place, onReady, onLoaded, onLost, onLeave }) {
  // One container's frame can't speak for another one: each is heard, and spoken to, under its own origin only.
  const { origin } = new URL(url);
  const isHere = origin === framesOf({});
  // A container can put a script of its own into its frame: that gets no microphone and can't lead this page away.
  const rights = isHere ? { allow: "clipboard-write; microphone" } : { allow: "clipboard-write", sandbox: "allow-scripts allow-same-origin" };
  const frame = element("iframe", { src: url, title: "Conversation", class: "waiting", ...rights });
  const asides = element("div", { class: "asides" });
  let receiving = Promise.resolve();
  let view = null;
  function noteSent(data, typed, { error, isCut, isAway }) {
    // The view sends nothing twice and would wait for the answer for ever. What he types is kept anyway.
    if ((isCut || isAway) && data.type !== "draft") self.cutAt ??= Date.now();
    if (data.type === "draft" && !error && sessionStorage.getItem(typed) === data.draft) sessionStorage.removeItem(typed);
    // It didn't arrive: back into the message box, of this window or the next one.
    const words = error && hisWords(data);
    if (!words) return;
    sessionStorage.setItem(typed, [words, sessionStorage.getItem(typed)].filter(Boolean).join("\n\n"));
    frame.contentWindow?.postMessage({ type: "panel", view, restore: words }, origin);
  }
  const say = sendTogether(
    (all) => call("POST", `/api/panels/${panel}/message`, all.length > 1 ? { together: all } : all[0]),
    // The last first: what comes back is put before what stands in the message box.
    (those, answer) => those.reverse().forEach(({ data, typed }) => noteSent(data, typed, answer)),
  );
  function heard(data) {
    const typed = typedOf(chat());
    if (data.type === "draft") sessionStorage.setItem(typed, data.draft);
    // One after the other, so that they arrive in the order in which the frame sent them.
    if (FOR_THE_SERVICE.includes(data.type)) say({ data, typed });
    view = data.view ?? view;
    if (data.type === "frameReady") {
      const place = JSON.parse(sessionStorage.getItem(placeOf(chat())));
      frame.contentWindow.postMessage({ type: "place", view, place, typed: sessionStorage.getItem(typed) }, origin);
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
    frame.contentWindow.postMessage(whole, origin);
  }
  const answer = (said) => call("POST", `/api/panels/${panel}/tile`, said);
  const self = {
    panel, url, origin, frame, heard, isThere: false, cutAt: null, remove, answer,
    show: () => frame.classList.remove("waiting"),
    receive: (event) => (receiving = receiving.then(() => pass(event))),
    tile: (tile) => showAside(asides, tile, answer),
    // From a container he gets it with a click only: otherwise it could put a command there at any moment.
    async clipboard(text) {
      const isDone = isHere && await navigator.clipboard.writeText(text).then(() => true, () => false);
      if (!isDone) showAside(asides, { kind: "copy", text });
    },
    reveal: () => frame.animate({ opacity: [0.3, 1] }, 600),
    close() {
      sessionStorage.removeItem(placeOf(chat()));
      return call("DELETE", `/api/panels/${panel}`);
    },
  };
  frame.addEventListener("load", () => setTimeout(() => {
    if (view === null) self.cutAt ??= Date.now();
  }, SPEAKS_WITHIN_MS));
  place.append(asides, frame);
  panels.set(panel, self);
  return self;
}

export const panelOf = (panel) => panels.get(panel);

addEventListener("message", ({ origin, source, data }) => {
  [...panels.values()].find((panel) => panel.frame.contentWindow === source && panel.origin === origin)?.heard(data);
});
