// What a container may tell the pages besides its sessions. It isn't trusted: every id in it must be one of its own, or the page would take
// its words for those of another session.
const ABOUT_SESSION = ["delivered", "undelivered"]
const ABOUT_PANEL = ["panel", "tile", "clipboard", "reveal", "title", "opened", "moved", "renewed", "closed"]

// The event for the pages, or null. claims(id): takes an id for this container, unless it is somebody else's; mayName(id): whether a session
// can be one of its own, also one that isn't heard of yet; urlOf(panel): where its frame is;
// nameOf(path): what the page calls a file there. What he sees of it without its session says on which machine it was said.
export function eventFrom(event, { claims, mayName, urlOf, nameOf, machine: { name } }) {
    const { type, panel, parcel, session, job } = event
    if (ABOUT_SESSION.includes(type)) return mayName(event.id) ? event : null
    if (type === "outcome") return claims(event.key) ? event : null
    if (type === "job") return mayName(job?.session) && claims(job.id) ? { ...event, machine: name } : null
    // How much each panel has said.
    if (type === "said") return { type, panels: Object.fromEntries(Object.entries(event.panels ?? {}).filter(([panel, count]) => Number.isInteger(count) && claims(panel))) }
    if (!ABOUT_PANEL.includes(type) || !claims(panel) || parcel !== undefined && !claims(parcel)) return null
    if (type === "moved") return mayName(session) ? event : null
    // A file there isn't one here of the same path.
    if (type === "tile" && event.tile?.kind === "file") return { ...event, tile: { ...event.tile, path: nameOf(event.tile.path) } }
    return type === "opened" ? { ...event, url: urlOf(panel), machine: name } : event
}
