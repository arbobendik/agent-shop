// preload for the service only: once FOLDER/arm holds N, the Nth change (file or signal) after that ends it with SIGKILL before it is made
import fsp from "node:fs/promises"; import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"
if (process.argv[1]?.endsWith("server/main.js")) {
  const H = process.env.AGENT_SHOP_HOME + "/..", die = process.kill.bind(process), app = fs.appendFileSync; let n = 0
  const armed = () => { try { return +fs.readFileSync(H + "/arm", "utf8") } catch { return 0 } }
  const step = what => { const a = armed(); if (!a) { n = 0; return } n++; app(H + "/ops", `${n} ${what}\n`); if (n === a) { app(H + "/ops", `KILLED ${n} ${what}\n`); die(process.pid, "SIGKILL"); for (;;); } }
  const mine = a => /\/(moved|projects|locks|starts|jobs)\//.test(String(a[0]))
  for (const k of ["rename", "rm", "writeFile"]) { const f = fsp[k]; fsp[k] = async (...a) => { if (mine(a)) { let s = ""; if (k === "writeFile" && /jobs/.test(a[0])) { try { const j = JSON.parse(a[1]); s = ` ${j.step}${j.handedOver ? " handed" : ""}` } catch {} } step(`${k} ${String(a[0]).replace(/.*\/(home|claude)\//, "").replace(/0000\d{4}-0000-4000-8000-[0-9a-f]{12}/g, "ID").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "JOB")}${s}`) } return f(...a) } }
  process.kill = (...a) => { if (a[1] !== 0) step(`kill ${a[1]}`); return die(...a) }
  syncBuiltinESMExports()
}
