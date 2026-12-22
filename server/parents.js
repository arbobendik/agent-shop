// The owner sets by hand who is whose manager; it outranks the team files.
import { setParent } from "./hierarchy.js"
import { Refusal, sendJson } from "./requests.js"
import { sessionOfId } from "./sessions.js"

// Whether somebody is above, or is, this session.
export function isAbove(id, session, managerOf) {
    for (let above = session, seen = new Set(); above && !seen.has(above); above = managerOf(above)) {
        if (above === id) return true
        seen.add(above)
    }
    return false
}

export async function changeParent(request, response, [, id], { manager }) {
    if (!sessionOfId(id)) throw new Refusal(404, "This session isn't known.")
    if (manager !== null && !(typeof manager === "string" && sessionOfId(manager))) throw new Refusal(400, "The manager must be a known session, or null for none.")
    await setParent(id, manager, managers => {
        if (manager && isAbove(id, manager, id => managers.get(id))) throw new Refusal(409, "This session stands above that one, so it can't be below it, too.")
    })
    sendJson(response, 200, {})
}
