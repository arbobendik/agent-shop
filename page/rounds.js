const AT_ONCE = 3;
const UNSENT = "The page was loaded again before its turn.";
const UNSURE = "The page was loaded again while this was on its way. Look into its chat before you send it again.";
const LOST = "The session ended before it read this.";

// The same words to several sessions, once to each, at most three on their way at a time over all rounds. A round is {kind, rows}, a
// row {id, name, state, text}: "waits" for its turn, "goes", "later" when the session reads it after its running step, "done", or
// "failed" with the reason in text. `tell(id, kind)` sends and answers as the service does; `changed(rounds)` hears of every step.
export function createRounds(tell, changed, stored = []) {
  const broken = (row) => ({ waits: { ...row, state: "failed", text: UNSENT }, goes: { ...row, state: "failed", text: UNSURE } })[row.state] ?? row;
  let rounds = stored.map(({ kind, rows }) => ({ kind, rows: rows.map(broken) }));
  const all = () => rounds.flatMap(({ kind, rows }) => rows.map((row) => ({ kind, row })));
  const under = (state) => all().filter(({ row }) => row.state === state);

  async function send({ kind, row }) {
    row.state = "goes";
    const { error, waiting } = await tell(row.id, kind);
    Object.assign(row, error ? { state: "failed", text: error } : { state: waiting ? "later" : "done", text: "" });
    goOn();
  }

  function goOn() {
    // Two messages to one session go one after the other.
    for (let next; under("goes").length < AT_ONCE && (next = under("waits").find(({ row }) => !under("goes").some((other) => other.row.id === row.id)));) send(next);
    changed(rounds);
  }

  return {
    show: goOn,
    // Whoever is still to get the same words gets them once.
    start(kind, sessions) {
      const due = new Set(all().filter((other) => other.kind === kind && ["waits", "goes"].includes(other.row.state)).map(({ row }) => row.id));
      const rows = sessions.filter(({ id }) => !due.has(id)).map(({ id, name }) => ({ id, name, state: "waits", text: "" }));
      if (rows.length) rounds = [...rounds, { kind, rows }];
      goOn();
    },
    again(round) {
      for (const row of round.rows) if (row.state === "failed") Object.assign(row, { state: "waits", text: "" });
      goOn();
    },
    settled({ type, id }) {
      for (const { row } of under("later")) if (row.id === id) Object.assign(row, type === "delivered" ? { state: "done" } : { state: "failed", text: LOST });
      changed(rounds);
    },
    close(round) {
      rounds = rounds.filter((other) => other !== round);
      changed(rounds);
    },
  };
}

// How a round stands: "5 of 7 delivered, 1 on its way".
export function standing({ rows }) {
  const count = (...states) => rows.filter(({ state }) => states.includes(state)).length;
  const more = [[count("goes", "waits"), "still to go"], [count("later"), "waiting to be read"], [count("failed"), "not delivered"]];
  return [`${count("done")} of ${rows.length} delivered`, ...more.filter(([number]) => number).map(([number, words]) => `${number} ${words}`)].join(", ");
}
export const isOver = ({ rows }) => rows.every(({ state }) => state === "done" || state === "failed");
