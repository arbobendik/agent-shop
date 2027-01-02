import { element, pictureOf } from "/box.js";
import { momentOf } from "/machines.js";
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

export function spanOf(length) {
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
  if (eta > now) return { large: moment(eta, now), small: `in ${spanOf(eta - now)}` };
  return { large: spanOf(now - eta), small: "over", isLate: true };
}

// Of an earlier time or task: it is dimmed, and the card marks its age.
export const isOld = ({ at, before }) => before || Date.now() - at > OLD_PICTURE;

// Of a machine that is away: nothing here says how it is now.
const THEN = { busy: "Was working", idle: "Was idle", waiting: "Needed an answer", ended: "Had ended" };

// Its container on another machine is gone before it came home.
export const lostWords = ({ lost, lastActivity }) => `Its container on ${lost.machine} is gone. Here lies its conversation from ${momentOf(lastActivity)}.`;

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

  function update(session, isDrawn) {
    const { show, title, background, away } = session;
    const eta = away ? { small: `last heard ${momentOf(away.since)}` } : etaWords(session);
    const isOwn = show.own === "status";
    const last = (session.lost ? lostWords(session) : show.problem) ?? show.text ?? (background ? "" : title ?? "");
    const line = away ? [THEN[session.state], last].filter(Boolean).join(": ") : last;
    // The session's own drawing speaks for itself, unless it also says when it will be done or what it does.
    const speaks = !background || Boolean(away) || isOwn || Boolean(show.problem) || Boolean(session.lost);
    large.textContent = eta.large ?? "";
    // Over a drawing of its own stands no word that says nothing: the card has it.
    small.textContent = background && !eta.large && !away ? "" : eta.small;
    large.classList.toggle("long", (eta.large ?? "").length > SHORT);
    words.classList.toggle("late", Boolean(eta.isLate));
    text.textContent = speaks ? line : "";
    text.className = `what${show.problem || show.bad ? " bad" : ""}${isOwn || show.problem || !show.text ? "" : " found"}`;
    const shown = background ? null : show.picture;
    const isBehind = away ? isDrawn || Boolean(address) : Boolean(shown || (background && (eta.large || text.textContent)));
    picture.classList.toggle("old", Boolean(shown) && isOld(shown));
    words.classList.toggle("over-picture", isBehind);
    words.classList.toggle("alone", away ? !isBehind : !shown && !background);
    if (!away) showPicture(shown?.address ?? null, session);
    return [eta.large, eta.small, speaks && line].filter(Boolean).join(" ");
  }
  return { picture, words, update };
}
