import { element, timeOfDay } from "/box.js";

let machines = [];

const isToday = (time) => new Date(time).toDateString() === new Date().toDateString();
// The time of the day, and the day if it isn't today; `short`: then only the day.
export function momentOf(time, { short = false } = {}) {
  if (isToday(time)) return timeOfDay(time);
  const day = new Date(time).toLocaleDateString("en", { day: "numeric", month: "short" });
  return short ? day : `${day}, ${timeOfDay(time)}`;
}

// The other machines as the service has them: {name, isThere, since, trouble, canCarry}, since: when it was heard last, canCarry: whether
// sessions can be moved there and back.
export const setMachines = (next = []) => (machines = next);
export const allMachines = () => machines;

// Marks a session of a machine that can't be reached: all the page knows of it is from `since`.
export function locate(session) {
  const machine = machines.find(({ name }) => name === session.machine);
  session.away = session.machine && !machine?.isThere ? { since: machine?.since ?? session.lastActivity } : null;
  return session;
}

// One sentence for each machine that is away, above the graph.
export function showMachines(sessions) {
  const strip = document.querySelector("#away");
  const away = machines.filter(({ isThere }) => !isThere);
  strip.hidden = !away.length;
  const lines = away.map(({ name, since, trouble }) => {
    const count = sessions.filter(({ machine }) => machine === name).length;
    const stays = count && `. Its ${count === 1 ? "session stands" : `${count} sessions stand`} here as last heard`;
    return [since ? `${name} can't be reached since ${momentOf(since)}${stays || ""}.` : `${name} hasn't answered yet.`, trouble ?? ""];
  });
  const news = JSON.stringify(lines);
  if (strip.dataset.told === news) return;
  strip.dataset.told = news;
  strip.replaceChildren(...lines.map(([text, trouble]) => element("li", {}, element("strong", {}, text), ` ${trouble}`)));
}
