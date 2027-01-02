const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 15_000;
const REFUSED = 403;
const LONGEST_SAID = 300;
const SECRET = document.querySelector("meta[name=agent-shop-secret]").content;

// Through the cache one tab would wait for the same request of another one, which for the stream never ends: the tab stayed empty for 20 s.
const PAST_CACHE = { cache: "no-store" };

// Whether the service gives its page with another secret than this one has. Not while it is away: a page loaded then would be the browser's
// own, which never comes back by itself. And not with the same secret: then loading it again doesn't help.
export async function hasNewSecret() {
  const text = await fetch("/", PAST_CACHE).then((answer) => answer.text()).then((text) => text, () => "");
  const secret = text.match(/<meta name="agent-shop-secret" content="([^"]+)">/)?.[1];
  return secret !== undefined && secret !== SECRET;
}

const request = (path, options) => fetch(path, { ...PAST_CACHE, ...options, headers: { "X-Agent-Shop-Secret": SECRET, "Content-Type": "application/json" } });

async function ask(method, path, body) {
  const response = await request(path, { method, body: JSON.stringify(body) }).then((response) => response, () => null);
  const text = await response?.text().then((text) => text, () => null);
  if (typeof text !== "string") return { error: "The service doesn't answer.", isAway: true };
  return { ...JSON.parse(text || "{}"), ...(!response.ok && { isRefused: true }) };
}

// What takes longer than a moment doesn't keep its connection, of which a browser has only a few: the service gives a key, and the
// answer comes on the stream.
const awaited = new Map(); // key: what takes the answer
function settle(key, answer) {
  awaited.get(key)?.(answer);
  awaited.delete(key);
}
// The stream can have told it before it was awaited, or while the page was cut off. A service that doesn't know it can't say either
// that nothing was done.
async function find(key) {
  const { outcome, error, isAway } = await ask("GET", `/api/outcomes/${key}`);
  if (outcome) settle(key, outcome);
  else if (error && !isAway) settle(key, { error, maybe: true });
}

// The service's answer as an object; one with `error`, a plain sentence, when it refused (then with `isRefused`, too) or didn't
// answer (`isAway`), or the other machine didn't (`isCut`).
export async function call(method, path, body) {
  let answer = await ask(method, path, body);
  // That of another machine can be under way there, too.
  while (answer.underway) {
    const key = answer.underway;
    answer = await new Promise((resolve) => {
      awaited.set(key, resolve);
      find(key);
    });
  }
  return answer;
}

export async function readLines(body, onEvent) {
  const hear = async (line) => onEvent(JSON.parse(line));
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const next = () => reader.read().then((part) => part, () => ({ done: true }));
  let rest = "";
  for (let part = await next(); !part.done; part = await next()) {
    const lines = (rest + part.value).split("\n");
    rest = lines.pop();
    // One that can't be shown costs itself only: the page must go on hearing of everything else.
    for (const line of lines.filter(Boolean)) await hear(line).catch((error) => console.error("An event can't be shown:", line.slice(0, LONGEST_SAID), error));
  }
}

// Reads the one stream for ever. onConnection gets "open", "lost", or "refused" when the service has a new secret.
export async function listen(onEvent, onConnection) {
  for (let pause = FIRST_PAUSE_MS; ; pause = Math.min(2 * pause, LONGEST_PAUSE_MS)) {
    const response = await request("/api/events").then((answer) => answer, () => null);
    if (response?.ok) {
      onConnection("open");
      [...awaited.keys()].forEach(find);
      await readLines(response.body, (event) => (event.type === "outcome" ? settle(event.key, event.answer) : onEvent(event)));
      pause = FIRST_PAUSE_MS;
    }
    onConnection(response?.status === REFUSED ? "refused" : "lost");
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}
