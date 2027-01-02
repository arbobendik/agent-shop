// What a manager reads about its people when one of them is on another machine. Composed here, from what this service knows.
import { quoted } from "./quoted.js"

const FAR = "It is on another machine than you, so SendMessage doesn't reach it."
const one = ({ name, session, folder }) => `your session ${quoted(name)} (${session}, folder ${quoted(folder ?? "unknown")})`

// news: {kind, name, session, folder, newSession}.
export const wordsOf = news => `From agent-shop, by the owner's click: ${WORDS[news.kind](news)}`
const WORDS = {
    copy: news => `a copy of ${one(news)} runs as session ${news.newSession}. You are its manager. ${FAR}`,
    swap: news => `${one(news)} was replaced by the session ${news.newSession} and permanently deleted. You are the new one's manager. ${FAR}`,
}
