import { element, pictureOf } from "/box.js";
import { smallPicture } from "/pictures.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// A clock's time; what is longer stands smaller, so that it stays one line with the time to go.
const SHORT = 6;
const IN_MINUTES = 90 * MINUTE;
const OLD_PICTURE = 2 * HOUR;
// Up to here a time says enough without its day, also after midnight.
const NEAR = 12 * HOUR;

const clock = (time) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayOf = (time) => new Date(time).toDateString();

function span(length) {
  if (length < IN_MINUTES) return `${Math.max(1, Math.round(length / MINUTE))} min`;
  return length < 2 * DAY ? `${Math.round(length / HOUR)} h` : `${Math.round(length / DAY)} days`;
}
function moment(time, now) {
  if (dayOf(time) === dayOf(now) || time - now < NEAR) return clock(time);
  const day = (how) => new Date(time).toLocaleDateString("en", how);
  return time - now < 6 * DAY ? `${day({ weekday: "short" })} ${clock(time)}` : day({ day: "numeric", month: "short" });
}

// When a session wants to be done: what stands large, what small beside it. What has ended is late no more.
export function etaWords({ state, show: { eta } }, now = Date.now()) {
  if (state === "ended") return { small: "ended" };
  if (eta === null) return { small: "no ETA" };
  if (eta > now) return { large: moment(eta, now), small: `in ${span(eta - now)}` };
  return { large: span(now - eta), small: "over", isLate: true };
}

// Of an earlier time or task: it is dimmed, and the card marks its age.
export const isOld = ({ at, before }) => before || Date.now() - at > OLD_PICTURE;

// What a box shows below its card: when it will be done, a line, and behind both the newest picture. All of it lies in the box's
// field, below the button that opens the chat.
export function createShow() {
  const picture = element("div", { class: "picture" });
  const large = element("strong", {});
  const small = element("small", {});
  const text = element("p", { class: "what" });
  const words = element("div", { class: "words-shown" }, element("p", { class: "eta" }, large, small), text);
  let address = null;

  // The old picture stays until the new one is there.
  function showPicture(next, session) {
    if (next === address) return;
    address = next;
    if (!next) return picture.replaceChildren();
    smallPicture(picture, pictureOf(session, next), () => next === address).then((canvases) => next === address && picture.replaceChildren(...canvases));
  }

  function update(session) {
    const { show, title, background } = session;
    const eta = etaWords(session);
    const isOwn = show.own === "status";
    const line = show.problem ?? show.text ?? (background ? "" : title ?? "");
    // The session's own drawing speaks for itself, unless it also says when it will be done or what it does.
    const speaks = !background || isOwn || Boolean(show.problem);
    large.textContent = eta.large ?? "";
    // Over a drawing of its own stands no word that says nothing: the card has it.
    small.textContent = background && !eta.large ? "" : eta.small;
    large.classList.toggle("long", (eta.large ?? "").length > SHORT);
    words.classList.toggle("late", Boolean(eta.isLate));
    text.textContent = speaks ? line : "";
    text.className = `what${show.problem || show.bad ? " bad" : ""}${isOwn || show.problem || !show.text ? "" : " found"}`;
    const shown = background ? null : show.picture;
    picture.classList.toggle("old", Boolean(shown) && isOld(shown));
    words.classList.toggle("over-picture", Boolean(shown) || (Boolean(background) && Boolean(eta.large || text.textContent)));
    words.classList.toggle("alone", !shown && !background);
    showPicture(shown?.address ?? null, session);
    return [eta.large, eta.small, speaks && line].filter(Boolean).join(" ");
  }
  return { picture, words, update };
}
