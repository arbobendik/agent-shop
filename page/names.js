// These sessions with names that tell them apart: where several have the same one, the beginning of the id stands behind it.
// Only for reading: what happens to whom is decided by the id alone.
export function toldApart(sessions) {
  const same = Map.groupBy(sessions, ({ name }) => name);
  const named = new Map(sessions.filter(({ name }) => name && same.get(name).length > 1).map(({ id, name }) => [id, `${name} (${id.slice(0, 8)})`]));
  const rename = (session) => ({ ...session, name: named.get(session.id) ?? session.name });
  return sessions.map((session) => ({ ...rename(session), ...(session.delete && { delete: session.delete.map((entry) => (entry.withOthers ? { ...entry, withOthers: entry.withOthers.map(rename) } : entry)) }) }));
}
