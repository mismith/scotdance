// Legacy records can hold numbers (or worse) where text belongs; one odd
// record mustn't crash a trigger or a whole backfill.
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** "First Last" from a record or appearance. */
export function personName(p: { firstName?: unknown, lastName?: unknown }): string {
  return `${text(p.firstName)} ${text(p.lastName)}`.trim();
}

/**
 * A team member with a profile: a first and a last name, more than
 * initials. "Clare" alone, or "E. Breeze", would join everyone of that name
 * at every competition into one profile, and send their followers strangers'
 * results; they stay on the team, just without one.
 */
export function linkableMember(m: { firstName?: unknown, lastName?: unknown }): boolean {
  const word = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\p{L}]/gu, '') : '');
  return word(m.firstName).length >= 2 && word(m.lastName).length >= 2;
}
