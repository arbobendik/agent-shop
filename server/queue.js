// Notifications come in bursts; one reading answers all that arrive in this time.
const SETTLE = 250

// A job that fails costs only itself: the log says which, and everything else goes on with what was read before.
export const attempt = (key, job) => Promise.resolve().then(job).catch(error => {
    console.error(`${key} failed: ${error.message}`)
    return null
})

// Lets so many of the jobs given to it run at once; the others wait in their order.
export function atMost(many) {
    const waiting = []
    let running = 0
    const next = () => running < many && waiting.shift()?.()
    return async job => {
        await new Promise(resolve => {
            waiting.push(() => {
                running++
                resolve()
            })
            next()
        })
        const outcome = await job().then(value => ({ value }), error => ({ error }))
        running--
        next()
        if (outcome.error) throw outcome.error
        return outcome.value
    }
}

// One job after another, each at most once in the queue.
const queued = new Set()
let last = Promise.resolve()
export function soon(key, job) {
    if (queued.has(key)) return
    queued.add(key)
    setTimeout(() => {
        queued.delete(key)
        inTurn(() => attempt(key, job))
    }, SETTLE)
}

// Whatever is noticed meanwhile waits until this job is done. A failure goes to the caller only.
export function inTurn(job) {
    const result = last.then(job)
    last = result.catch(() => {})
    return result
}

// Of a move, one step of a session after the other: one that was asked for when the connection broke off can still be at work here when the move asks
// for the next one, and would undo it.
const turns = new Map() // session: when its last step is over
export const inOrder = step => (id, body) => {
    const answer = (turns.get(id) ?? Promise.resolve()).then(() => step(id, body)), over = answer.then(() => {}, () => {})
    turns.set(id, over)
    over.then(() => turns.get(id) === over && turns.delete(id))
    return answer
}
