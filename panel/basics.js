// The small value types of the editor interface that the extension builds and compares.
import { join } from "node:path/posix"

const URI_PARTS = /^(?:([^:/?#]+):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s

const encodePart = text => encodeURIComponent(text).replace(/[!'()*]/g, sign => "%" + sign.charCodeAt(0).toString(16).toUpperCase())
const encodePath = path => path.split("/").map(encodePart).join("/")

export class Uri {
    constructor({ scheme = "file", authority = "", path = "", query = "", fragment = "" }) {
        Object.assign(this, { scheme, authority, path, query, fragment })
    }
    static file(path) {
        return new Uri({ path: path.startsWith("/") ? path : "/" + path })
    }
    static from(parts) {
        return new Uri(parts)
    }
    static parse(text) {
        const [, scheme, authority = "", path, query = "", fragment = ""] = URI_PARTS.exec(text)
        return new Uri({
            scheme,
            authority: decodeURIComponent(authority),
            path: decodeURIComponent(path),
            query: decodeURIComponent(query),
            fragment: decodeURIComponent(fragment),
        })
    }
    static joinPath(base, ...parts) {
        return base.with({ path: join(base.path, ...parts) })
    }
    get fsPath() {
        return this.path
    }
    with(change) {
        return new Uri({ ...this, ...change })
    }
    toString() {
        const host = this.authority || this.scheme === "file" ? "//" + this.authority : ""
        const query = this.query && "?" + encodePart(this.query)
        const fragment = this.fragment && "#" + encodePart(this.fragment)
        return `${this.scheme}:${host}${encodePath(this.path)}${query}${fragment}`
    }
    toJSON() {
        return { ...this, fsPath: this.fsPath, external: this.toString() }
    }
}

export class Disposable {
    constructor(dispose) {
        this.dispose = dispose
    }
    static from(...parts) {
        return new Disposable(() => parts.forEach(part => part.dispose()))
    }
}

export class EventEmitter {
    listeners = new Set()
    event = (listener, self, disposables) => {
        const entry = value => listener.call(self, value)
        this.listeners.add(entry)
        const disposable = new Disposable(() => this.listeners.delete(entry))
        disposables?.push(disposable)
        return disposable
    }
    fire(value) {
        for (const listener of [...this.listeners]) listener(value)
    }
    dispose() {
        this.listeners.clear()
    }
}
