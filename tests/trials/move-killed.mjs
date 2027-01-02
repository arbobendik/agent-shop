// node tests/trials/move-killed.mjs there|back here|far FIRST STRIDE [goesOn]
import fs from "node:fs"; import { setTimeout as wait } from "node:timers/promises"
const [, , way, side, first, stride, goes] = process.argv
process.env.NODE_OPTIONS = `--import=${import.meta.dirname}/kill-at.mjs`
const W = await import("../move-world.js"), { at, ID } = await import("../world.js")
const { here, far, made, move, say, session, lock, fileOf } = W, base = side === "here" ? "" : "far", one = side === "here" ? here : far
const runs = (n, where) => fs.existsSync(fileOf(n, where)) && !fs.existsSync(at(where, "home/moved", ID(n)))
const until = async (f, ms = 20000) => { for (const e = Date.now() + ms; Date.now() < e; await wait(20)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v } return null }
const begun = Date.now(); let n = 0
for (let N = +first; Date.now() - begun < 75_000; N += +stride) {
  n++; await made(n)
  if (way === "back") { await move(n, "harbour"); if (!await until(async () => (await session(n))?.machine === "harbour" && !(await session(n)).job)) { console.log(N, "SETUP"); continue } say(n, "done there", "far"); await until(async () => (await session(n)).show.text === "done there") }
  fs.rmSync(at(base, "ops"), { force: true }); fs.writeFileSync(at(base, "arm"), String(N))
  const notes = new Set(), to = way === "back" ? null : "harbour"; let killed = null, again = 0, over = null, prior = null
  move(n, to, { goesOn: goes === "goesOn" }).catch(() => {})
  for (const end = Date.now() + 40_000; Date.now() < end; await wait(15)) {
    if (runs(n, "") && runs(n, "far")) notes.add("BOTH RUN")
    if (one.child.signalCode || one.child.exitCode !== null) { killed = fs.readFileSync(at(base, "ops"), "utf8").trim().split("\n").at(-1); fs.rmSync(at(base, "arm"), { force: true }); prior = `${lock(n)}/${lock(n, "far")}`; await one.start(); if (side === "here") await until(async () => (await here.seen()).machines[0].isThere) }
    const s = await session(n).catch(() => null), job = s?.job
    if (job?.needs === "again" && again++ < 4) { notes.add(`asks: ${job.text}`.slice(0, 160)); await here.ask("POST", `/api/jobs/${job.id}/again`, {}).catch(() => {}); await wait(300); continue }
    if (job?.step === "failed") { over = `failed: ${job.error}`; break }
    if (s && !job && (killed || s.machine === to)) { if (s.machine === to) { over = "moved"; break } await wait(400); const t = await session(n).catch(() => null); if (t && !t.job) { over = t.machine === to ? "moved" : "stays"; break } }
  }
  await wait(50); fs.rmSync(at(base, "arm"), { force: true })
  const [a, b] = [runs(n, ""), runs(n, "far")], text = where => { try { return fs.readFileSync(fileOf(n, where), "utf8") } catch { return "" } }, told = ((text("") + text("far")).match(/you have been moved/g) ?? []).length
  console.log(`${N} ${killed ?? "not killed"} | locks then ${prior} | ${over ?? "NOT OVER " + JSON.stringify((await session(n).catch(() => null))?.job)?.slice(0, 200)} | runs here ${a} there ${b}${goes ? ` told ${told}` : ""}${a === b ? " WRONG" : ""}${(way === "back" && !(text("") + text("far")).includes("done there")) ? " LOST" : ""} ${[...notes].join("; ")}`)
  if (!killed) { console.log("all:", fs.existsSync(at(base, "ops")) ? fs.readFileSync(at(base, "ops"), "utf8").trim().split("\n").length : 0); break }
}
for (const { child } of [here, far]) child.kill("SIGKILL")
await wait(300)
process.exit()
