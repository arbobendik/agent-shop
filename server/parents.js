// The owner sets by hand who is whose manager; it outranks the team files and whoever started it.
import { isAbove, setParent } from "./hierarchy.js"
import { Refusal, sendJson } from "./requests.js"
import { managerOf, sessionOfId } from "./sessions.js"

export async function changeParent(request, response, [, id], { manager }) {
    if (!sessionOfId(id)) throw new Refusal(404, "This session isn't known.")
    if (manager !== null && !(typeof manager === "string" && sessionOfId(manager))) throw new Refusal(400, "The manager must be a known session, or null for none.")
    await setParent(id, manager, hierarchy => {
        if (manager && isAbove(id, manager, other => managerOf(other, hierarchy))) throw new Refusal(409, "This session stands above that one, so it can't be below it, too.")
    })
    sendJson(response, 200, {})
}
