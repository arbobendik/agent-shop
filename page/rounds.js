const AT_ONCE = 3;
const SLOWEST_MS = 3 * 60_000;
const LATE_MS = 10 * 60_000;
const UNSENT = "The page was loaded again before its turn.";
const AWAY = "The service doesn't answer, so this wasn't sent.";
const UNSURE = "Nobody knows whether this arrived. Look into its chat before you send it again.";
const NO_ANSWER = "No answer from it so far. It may still read this.";
const LOST = "The session ended before it read this.";

// The same words to several sessions, once to each, at most three on their way at a time over all rounds. A round is {id, kind,
// rows}, a row {id, name, key, since, state, text}: "waits" for its turn, "goes", "later" when the session reads it after its running
// step, "done", "failed" when it surely wasn't given, or "unsure"; "asked" while the service looks up what became of it. Only the
// failed ones are tried again.
// `tell(id, kind, key)` sends; `ask(id, kind, key, since)` sends nothing and says what became of it by the service's own record;
// `changed(rounds)` hears of every step.
export function createRounds({ tell, ask, changed }, stored = []) {
  let rounds = stored;
  let isHeld = false;
  const all = () => rounds.flatMap(({ kind, rows }) => rows.map((row) => ({ kind, row })));
  const under = (...states) => all().filter(({ row }) => states.includes(row.state));

  function settle(row, { at, waiting, error, never, maybe, isAway }) {
    if (at) Object.assign(row, { state: "done", text: "" });
    else if (waiting) wait(row, "later", LATE_MS, NO_ANSWER);
    else if (isAway || maybe) Object.assign(row, { state: "unsure", text: isAway ? UNSURE : error });
    else Object.assign(row, { state: "failed", text: error ?? (never ? UNSENT : UNSURE) });
  }

  // Every row comes to an end, at the latest with "no answer".
  function wait(row, state, longest, text) {
    Object.assign(row, { state, text: "" });
    const end = setTimeout(() => {
      if (row.state !== state) return;
      Object.assign(row, { state: "unsure", text });
      goOn();
    }, longest);
    end.unref?.();
  }

  async function send({ kind, row }) {
    Object.assign(row, { key: crypto.randomUUID(), since: Date.now() });
    wait(row, "goes", SLOWEST_MS, UNSURE);
    const answer = await tell(row.id, kind, row.key);
    settle(row, answer);
    if (answer.isAway) for (const { row: next } of under("waits")) Object.assign(next, { state: "failed", text: AWAY });
    goOn();
  }

  // Only what the service's record says surely never went counts as failed.
  async function find({ kind, row }) {
    wait(row, "asked", SLOWEST_MS, UNSURE);
    const answer = await ask(row.id, kind, row.key, row.since);
    settle(row, answer.isRefused ? { isAway: true } : answer);
    goOn();
  }

  function goOn() {
    // Two messages to one session go one after the other.
    const free = () => under("waits").find(({ row }) => !under("goes").some((other) => other.row.id === row.id));
    for (let next; !isHeld && under("goes").length < AT_ONCE && (next = free());) send(next);
    changed(rounds);
  }

  return {
    // After a reload nothing is sent by itself, and the service is asked about what was on its way.
    resume() {
      for (const { row } of under("waits")) Object.assign(row, { state: "failed", text: UNSENT });
      under("goes", "asked", "later", "unsure").forEach(find);
      changed(rounds);
    },
    // Whoever is still to get the same words gets them once.
    start(kind, sessions) {
      const due = new Set(under("waits", "goes").filter((other) => other.kind === kind).map(({ row }) => row.id));
      const rows = sessions.filter(({ id }) => !due.has(id)).map(({ id, name }) => ({ id, name, state: "waits", text: "" }));
      if (rows.length) rounds = [...rounds, { id: crypto.randomUUID(), kind, rows }];
      goOn();
    },
    again(id) {
      for (const row of rounds.find((round) => round.id === id).rows) if (row.state === "failed") Object.assign(row, { state: "waits", text: "" });
      goOn();
    },
    settled({ type, id }) {
      for (const { row } of under("later", "unsure")) if (row.id === id && (row.state === "later" || row.text === NO_ANSWER)) Object.assign(row, type === "delivered" ? { state: "done", text: "" } : { state: "failed", text: LOST });
      changed(rounds);
    },
    close(id) {
      rounds = rounds.filter((round) => round.id !== id);
      changed(rounds);
    },
    // While the page is left nothing more is sent: nobody would hear what became of it.
    hold(on) {
      isHeld = on;
      if (!on) goOn();
    },
  };
}

const PARTS = [["still to go", "waits", "goes"], ["being looked up", "asked"], ["waiting to be read", "later"], ["not delivered", "failed"], ["uncertain", "unsure"]];
// How a round stands: "5 of 7 delivered, 1 still to go".
export function standing({ rows }) {
  const count = (states) => rows.filter(({ state }) => states.includes(state)).length;
  const parts = PARTS.map(([words, ...states]) => [count(states), words]).filter(([number]) => number);
  return [`${count(["done"])} of ${rows.length} delivered`, ...parts.map((part) => part.join(" "))].join(", ");
}
export const isOver = ({ rows }) => !rows.some(({ state }) => ["waits", "goes", "asked"].includes(state));
