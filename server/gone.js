// The one proof under which anything is done here with a session that was moved away and hasn't come home: its container doesn't exist any
// more. That it isn't listed doesn't say so: its agent-shop may only not answer, while the session runs. So the program that carries has to.
import { carry } from "./carry.js"
import { isGone } from "./containers.js"
import { forgetLeft } from "./left.js"
import { movedAs } from "./moved.js"
import { inOrder } from "./queue.js"
import { Refusal } from "./requests.js"

// Refuses without that proof, otherwise answers the lock. state: the one it has to be in.
export async function proveGone(id, state = "away") {
    const gone = isGone(id), moved = await movedAs(id)
    if (gone === null) throw new Refusal(502, `${moved.machine} can't be reached now, so nobody knows whether the session runs there.`)
    if (!gone || moved?.state !== state) throw new Refusal(409, "The container of this session isn't gone, or nobody can be sure of it yet. Look again in a minute.")
    const { machine, container, folder } = moved, unknown = why => `Nobody can say whether the container ${container} on ${machine} still exists, so the session stays locked. ${why}`
    const said = await carry(machine, "check", { session: id, to: "here", container, folder, paths: [] }).catch(({ message }) => Promise.reject(new Refusal(502, unknown(message))))
    if (said.gone !== true) throw new Refusal(409, `The container ${container} still exists on ${machine}, although it isn't listed. The session may run in it, so it stays locked here.`)
    // The answer took its time.
    if (isGone(id) !== true || (await movedAs(id))?.state !== state) throw new Refusal(409, unknown("Something has changed there meanwhile."))
    await forgetLeft(machine, container)
    return moved
}
// The same once a copy of it that is being brought back has come: then there is nothing to prove any more.
export const proveGoneAfter = inOrder(id => proveGone(id))
