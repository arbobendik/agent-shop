import { element, icon } from "/box.js";
import { present } from "/job.js";

const ASKS = document.querySelector("#asks");
const TITLE = document.title;
const KIND_WORDS = { wipe: "delete" };
let told = "";

// What a copy, a swap or a deletion asks him stands below the header until it is answered, wherever its box is, and its
// number in the title of the tab. A name leads to the box: `showBox(id)`.
export function showAsks(sessions, showBox) {
  const asking = sessions.filter(({ job, away }) => job?.needs && !away);
  const news = JSON.stringify(asking.map(({ id, name, machine, job }) => [id, name, machine, job.id, job.step, job.needs, job.text]));
  if (news === told) return;
  told = news;
  document.title = asking.length ? `(${asking.length}) ${TITLE}` : TITLE;
  ASKS.hidden = !asking.length;
  ASKS.replaceChildren(...asking.map((session) => {
    const { words, buttons } = present(session, session.job);
    const name = element("button", { class: "name", title: "Show its box" }, session.name);
    name.addEventListener("click", () => showBox(session.id));
    const problem = element("span", { class: "problem", role: "alert" });
    const row = element("li", {}, icon("waiting"), element("p", { role: "status" }, name, `${session.machine ? ` on ${session.machine}` : ""} · ${KIND_WORDS[session.job.kind] ?? session.job.kind}: ${words}`), problem);
    row.append(...buttons.map(({ label, press }) => {
      const button = element("button", { class: "squircle" }, label);
      button.addEventListener("click", async () => (problem.textContent = (await press()) ?? ""));
      return button;
    }));
    return row;
  }));
}
