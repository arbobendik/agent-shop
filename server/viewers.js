// Which program of his desktop may show a file. Only kinds that are looked at and never run are here, each known by its
// ending and by how its content begins. The program for the kind is started itself: xdg-open would judge the content anew, and
// give a Windows program with a harmless name to Wine.
import { execFile } from "node:child_process"
import { access, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { extname, join } from "node:path"
import { partOf } from "./file-kind.js"

const begins = (...ways) => head => ways.some(way => head.startsWith(way))
const ZIP = begins("PK\x03\x04"), ID3 = begins("ID3", "\xff\xfb", "\xff\xf3", "\xff\xf2"), EBML = begins("\x1a\x45\xdf\xa3"), OGG = begins("OggS"), GZIP = begins("\x1f\x8b")
const riff = kind => head => head.startsWith("RIFF") && head.slice(8, 12) === kind, movie = head => head.slice(4, 8) === "ftyp"
const office = kind => [`application/vnd.openxmlformats-officedocument.${kind}`, ZIP, true], open = kind => [`application/vnd.oasis.opendocument.${kind}`, ZIP, true]
// ending: [kind, whether a content begins like it, whether it is an office document, which could have macros]
const KINDS = {
    ".png": ["image/png", begins("\x89PNG")], ".jpg": ["image/jpeg", begins("\xff\xd8\xff")], ".jpeg": ["image/jpeg", begins("\xff\xd8\xff")], ".gif": ["image/gif", begins("GIF8")],
    ".webp": ["image/webp", riff("WEBP")], ".avif": ["image/avif", movie], ".bmp": ["image/bmp", begins("BM")], ".tif": ["image/tiff", begins("II*\0", "MM\0*")], ".tiff": ["image/tiff", begins("II*\0", "MM\0*")],
    ".exr": ["image/x-exr", begins("\x76\x2f\x31\x01")], ".hdr": ["image/vnd.radiance", begins("#?RADIANCE", "#?RGBE")], ".psd": ["image/vnd.adobe.photoshop", begins("8BPS")], ".pdf": ["application/pdf", begins("%PDF-")],
    ".mp3": ["audio/mpeg", ID3], ".wav": ["audio/x-wav", riff("WAVE")], ".flac": ["audio/flac", begins("fLaC")], ".ogg": ["audio/ogg", OGG], ".opus": ["audio/x-opus+ogg", OGG], ".m4a": ["audio/mp4", movie],
    ".mp4": ["video/mp4", movie], ".mov": ["video/quicktime", movie], ".mkv": ["video/x-matroska", EBML], ".webm": ["video/webm", EBML], ".avi": ["video/x-msvideo", riff("AVI ")],
    ".zip": ["application/zip", ZIP], ".7z": ["application/x-7z-compressed", begins("7z\xbc\xaf\x27\x1c")], ".tar": ["application/x-tar", head => head.slice(257, 262) === "ustar"],
    ".tgz": ["application/x-compressed-tar", GZIP], ".tar.gz": ["application/x-compressed-tar", GZIP], ".tar.xz": ["application/x-xz-compressed-tar", begins("\xfd7zXZ\0")], ".tar.zst": ["application/x-zstd-compressed-tar", begins("\x28\xb5\x2f\xfd")],
    ".docx": office("wordprocessingml.document"), ".xlsx": office("spreadsheetml.sheet"), ".pptx": office("presentationml.presentation"), ".odt": open("text"), ".ods": open("spreadsheet"), ".odp": open("presentation"),
}
const HEAD = 512
// A zip lists what it has at its end. One whose list is longer than this isn't looked through, and so not opened.
const LONGEST_LIST = 1 << 20
const END_OF_LIST = "PK\x05\x06"
// Unsigned macros are blocked by LibreOffice itself; this keeps away what says openly that it has some.
const MACROS = /vba|Basic\/|Scripts\/|macrosheets|activeX|oleObject/i

const text = async (...place) => (await partOf(...place))?.toString("latin1") ?? ""

async function mayHaveMacros(real, size) {
    const start = Math.max(0, size - LONGEST_LIST), tail = await text(real, start, size - start), end = tail.lastIndexOf(END_OF_LIST)
    if (end < 0 || end + 20 > tail.length) return true
    const from = Buffer.from(tail.slice(end + 16, end + 20), "latin1").readUInt32LE() - start
    return from < 0 || from > end || MACROS.test(tail.slice(from, end))
}

async function kindOf(real, size) {
    const name = real.toLowerCase(), [kind, isIt, isOffice] = KINDS[name.match(/\.tar\.\w+$/)?.[0]] ?? KINDS[extname(name)] ?? []
    if (!kind || !isIt(await text(real, 0, HEAD))) return null
    return isOffice && await mayHaveMacros(real, size) ? null : kind
}

const places = () => [process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), join(homedir(), ".local/share/flatpak/exports/share"), "/var/lib/flatpak/exports/share",
    ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")].map(place => join(place, "applications"))

// {name, entry: its .desktop file} of the program he has chosen for a kind, or null.
async function programFor(kind) {
    const entry = await new Promise(resolve => execFile("xdg-mime", ["query", "default", kind], (error, said) => resolve(error ? "" : said.trim())))
    if (!/^[\w.@+-]+\.desktop$/.test(entry)) return null
    for (const place of places()) if (await access(join(place, entry)).then(() => true, () => false)) {
        // Its other sections name single actions, such as a new private window.
        const [, main = ""] = (await readFile(join(place, entry), "utf8")).split(/^\[Desktop Entry\]$/m), name = main.split(/^\[/m)[0].match(/^Name=(.+)$/m)?.[1]
        return name ? { name, entry: join(place, entry) } : null
    }
    return null
}

// The program that may show this file, or null.
export async function viewerOf(real, size) {
    const kind = await kindOf(real, size)
    return kind && programFor(kind)
}
