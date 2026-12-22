// Names and folders that an agent chose, for a text in the service's own voice: one line, in quotation marks, so that nobody
// can speak through them.
const LONGEST = 200

export const quoted = text => `"${text.replace(/[\s\p{C}\p{Zl}\p{Zp}]+/gu, " ").replaceAll('"', "'").slice(0, LONGEST)}"`
