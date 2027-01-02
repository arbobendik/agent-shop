// Loaded into a service before anything else: once HOME/../arm holds "N HOW RUN", something happens right before its Nth change of a file of a
// move, or its Nth signal: kill ends the service, cut ends the program that connects, away keeps that from coming back until the
// trial lets it, gone takes the container out of the list.
import { appendFileSync, existsSync, promises, readFileSync, renameSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import { join } from "node:path"

if (process.argv[1]?.endsWith("server/main.js")) {
    const HERE = join(process.env.AGENT_SHOP_HOME, ".."), at = name => join(HERE, name), signal = process.kill.bind(process), write = writeFileSync
    const connection = () => +readFileSync(at("net.pid"), "utf8")
    const HOW = {
        kill: () => signal(process.pid, "SIGKILL"),
        cut: () => signal(connection(), "SIGKILL"),
        away: () => renameSync(at("net"), at("net.off")) ?? signal(connection(), "SIGKILL"),
        gone: () => write(at("net.new"), '{"containers":{}}') ?? renameSync(at("net.new"), at("net")),
    }
    let number = 0, last = null
    const before = what => {
        if (!existsSync(at("arm"))) return
        const [wanted, how, run] = readFileSync(at("arm"), "utf8").split(" ")
        if (run !== last) [number, last] = [0, run]
        appendFileSync(at("steps"), `${++number === +wanted ? `${how.toUpperCase()} ` : ""}${number} ${what}\n`)
        if (number === +wanted) HOW[how]()
    }
    const named = path => path.replace(/.*\/(?:home|claude)\//, "").replace(/0000\d{4}-0000-4000-8000-[0-9a-f]{12}/g, "ID").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "JOB")
    for (const name of ["rename", "rm", "writeFile"]) {
        const real = promises[name]
        promises[name] = async (path, ...more) => {
            const step = name === "writeFile" && /\/jobs\//.test(path) ? ` ${JSON.parse(more[0]).step}` : ""
            if (/\/(?:moved|projects|locks|starts|jobs)\//.test(path)) before(`${name} ${named(path)}${step}`)
            return real(path, ...more)
        }
    }
    process.kill = (pid, name) => {
        if (name !== 0) before(`signal ${name}`)
        return signal(pid, name)
    }
    syncBuiltinESMExports()
}
