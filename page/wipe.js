import { element } from "/box.js";
import { openDialog, sizeOf } from "/dialog.js";
import { call } from "/stream.js";

const KINDS = { lines: ({ lines }) => `only its ${lines} lines`, entry: () => "only its entry" };
const FEW = 6;

const names = (sessions) => sessions.map(({ name, title }) => (title ? `${name} (${title})` : name)).join(", ");
const sum = (entries) => entries.reduce((total, { bytes }) => total + bytes, 0);

const extent = (entry, keep) => KINDS[entry.kind]?.(entry)
  ?? sizeOf(entry.bytes) + (keep.some(({ path }) => path.startsWith(`${entry.path}/`)) ? ", except what stays" : "")
    + (entry.withOthers?.length ? `, also used by ${names(entry.withOthers)}, deleted before` : "");

// A session of another machine is named with it: the paths there look like those of this computer.
export const placed = ({ name, machine }) => (machine ? `${name} on ${machine}` : name);

const pathList = (entries, keep) => element("ul", { class: "paths squircle" }, ...entries.map((entry) =>
  element("li", {}, element("code", {}, entry.path), element("span", {}, extent(entry, keep)))));

// What stays, by reason; long lists are folded.
export function kept(entries) {
  const groups = Object.entries(Object.groupBy(entries, ({ reason }) => reason));
  return groups.map(([reason, same]) => element("details", same.length > FEW ? {} : { open: "" },
    element("summary", {}, `${reason} (${same.length})`), element("ul", { class: "paths squircle" }, ...same.map(({ path }) => element("li", {}, element("code", {}, path))))));
}

export const section = (title, ...parts) => element("section", {}, element("h3", {}, title), ...parts);

// What a swap deletes once the new session is confirmed, as the service has it in the job's record.
export const whatGoes = ({ willDelete: goes, willStay: stays }, { machine }) => (goes
  ? [section(`Goes ${machine ? `on ${machine} ` : ""}once the new session is confirmed, ${sizeOf(sum(goes))} in all`, pathList(goes, stays)), ...(stays.length ? [section("Stays", ...kept(stays))] : [])]
  : [element("p", {}, "The list of what goes is being made. Open this again in a moment.")]);

// The list as the service gives it: everything that goes, what stays and why, and whom it concerns. Answers the parts, how much
// goes, and what he chose about an .agent folder that ended sessions used, too, or that its successor needs, or that he was asked about before.
// machine: where the session is, null for this computer. `changed` hears of another choice.
export function describe({ process, manager, people, jobs, formerSessions, goOn = [], delete: all, keep }, { ticked = true, heir, isNeeded, isChoice, managerGoes, machine }, changed = () => {}) {
  const shared = formerSessions.length || isNeeded || isChoice ? all.find(({ kind, here }) => kind === "agent" && !here) : null;
  const box = element("input", { type: "checkbox", ...(ticked && { checked: "" }) });
  // What lies on this computer of a session on another machine, often at the same paths. Of a new session's folder there is no question here.
  const isHere = ({ here }) => here;
  const stayingHere = heir ? all.filter(({ here, kind }) => here && kind === "agent").map(({ path }) => ({ path, here: true, reason: "Its successor goes on working there." })) : [];
  const going = all.filter((entry) => entry !== shared && !stayingHere.some(({ path }) => entry.here && entry.path === path));
  const [fromThere, fromHere] = [going.filter((entry) => !isHere(entry)), going.filter(isHere)];
  const keptHere = [...keep.filter(isHere), ...stayingHere];
  const facts = [
    process ? `It is running (process ${process.pid}) and is ended first.` : "It isn't running.",
    managerGoes ? `Its manager ${manager.name} goes, too.` : manager ? `Its manager ${manager.name} is told.` : "It has no manager to tell.",
    people.length && `${heir ? "Below the new session" : "Without a manager"} afterwards: ${names(people)}.`,
    goOn.length && `Others stay in its container: ${goOn.join(", ")}.`,
    jobs.length && `Started by it and not ended: ${jobs.map(({ pid, command }) => `${command} (${pid})`).join("; ")}.`,
  ];
  const choice = shared && element("label", { class: "choice squircle" }, box, element("span", {}, `Also delete ${isNeeded ? "what the old session left in " : ""}`, element("code", {}, shared.path), machine ? ` on ${machine}` : "",
    ` (${extent(shared, keep)})`, formerSessions.length ? `, shared with ${formerSessions.length === 1 ? "this ended session" : `these ${formerSessions.length} ended sessions`}: ${names(formerSessions)}` : "",
    isNeeded ? ". Its successor loses the handover, results and waiting jobs there." : ""));
  const bytes = () => sum(shared && box.checked ? [shared, ...going] : going);
  const keptThere = keep.filter((entry) => !isHere(entry));
  const there = machine ? [element("p", {}, `On ${machine}:`)] : [];
  const goes = section("", ...there, pathList(fromThere, keptThere), ...(fromHere.length ? [element("p", {}, "On this computer, once it is gone there:"), pathList(fromHere, keptHere)] : []));
  const stays = section("Stays");
  function showChoice() {
    goes.firstElementChild.textContent = `Deleted for good, ${sizeOf(bytes())} in all`;
    const whole = isNeeded && shared && !box.checked;
    const left = whole ? [{ path: shared.path, reason: "Its successor goes on working there." }, ...keptThere.filter(({ path }) => !path.startsWith(`${shared.path}/`))] : keptThere;
    stays.replaceChildren(stays.firstElementChild, ...(left.length ? there.map((words) => words.cloneNode(true)) : []), ...kept(left), ...(keptHere.length ? [element("p", {}, "On this computer:"), ...kept(keptHere)] : []));
    stays.hidden = left.length + keptHere.length === 0;
  }
  box.addEventListener("change", () => {
    showChoice();
    changed();
  });
  showChoice();
  const factList = element("ul", { class: "facts-list" }, ...facts.filter(Boolean).map((text) => element("li", {}, text)));
  return { facts: factList, choice, goes, stays, bytes, sharedAgentFolder: () => (shared ? box.checked : undefined) };
}

// Asks with the full list, then starts the job. If the list has grown since he saw it, the new one is shown instead.
// `heir`: a new session takes its place; `isNeeded`: it needs the .agent folder, which stays unless he ticks it; `firstChoice`: what he chose about
// that folder at the start of the job. `intro` stands above the list; `job` is the one that asks, with the list to begin with.
export async function confirmWithList(session, { title, doIt, path, heir = false, isNeeded = false, firstChoice = null, intro = [], job = null }) {
  let list = null;
  let shown = null;
  const take = (next) => {
    list = next;
    // A choice he has made stays made.
    shown = describe(next, { ticked: shown?.sharedAgentFolder() ?? firstChoice ?? !isNeeded, heir, isNeeded, isChoice: firstChoice !== null, machine: session.machine });
    dialog.fill(...intro, shown.facts, ...(shown.choice ? [shown.choice] : []), shown.goes, shown.stays);
  };
  const dialog = openDialog(title, doIt, async () => {
    const answer = await call("POST", path, { digest: list.digest, sharedAgentFolder: shown.sharedAgentFolder() });
    if (answer.digest) take(answer);
    return answer.error;
  }, { job });
  const answer = job?.list ?? await call("GET", `/api/sessions/${session.id}/wipe`);
  if (answer.error) dialog.fail(answer.error);
  else take(answer);
}

// Of one whose container is gone nothing else is left.
const lastOf = ({ name, lost }) => (lost ? [element("p", {}, `The container of ${name} on ${lost.machine} is gone, so this is all that is left of it. Afterwards it can't be brought back.`)] : []);

export const wipe = (session) => confirmWithList(session, { title: `Delete ${placed(session)} for good?`, doIt: "Delete for good", path: `/api/sessions/${session.id}/wipe`, intro: lastOf(session) });
