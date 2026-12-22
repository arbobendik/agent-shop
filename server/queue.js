// Notifications come in bursts; one reading answers all that arrive in this time.
const SETTLE = 250

// A job that fails costs only itself: the log says which, and everything else goes on with what was read before.
export const attempt = (key, job) => Promise.resolve().then(job).catch(error => {
    console.error(`${key} failed: ${error.message}`)
    return null
})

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
