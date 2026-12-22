import type { Reference } from 'firebase-admin/database';

/**
 * The one email address someone typed, or null when it isn't exactly one:
 * Postmark reads commas in `To` as more recipients, and `Name <address>`.
 */
export function oneAddress(value: unknown): string | null {
  const address = typeof value === 'string' ? value.trim() : '';
  return address.length <= 254 && /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\".]+$/.test(address) ? address : null;
}

// Far more than anyone running a week of competitions sends in a day.
export const INVITES_PER_DAY = 50;

/** Counts an invite email against its sender's day (UTC): false once they've sent the day's worth. */
export async function countInvite(limits: Reference, uid: string, now = Date.now()): Promise<boolean> {
  const day = new Date(now).toISOString().slice(0, 10);
  const { committed } = await limits.child(uid).transaction((current) => {
    const sent = current?.day === day ? current.sent : 0;
    return sent >= INVITES_PER_DAY ? undefined : { day, sent: sent + 1 };
  });
  return committed;
}

/** Who an invite's email goes to. Throws when it shouldn't go out: the invite is then flagged, and its link can be sent another way. */
export async function inviteRecipient(limits: Reference, invite: any, uid: string): Promise<string> {
  const to = oneAddress(invite?.payload?.email);
  if (!to) throw new Error('not one email address');
  if (!(await countInvite(limits, uid))) throw new Error('too many invites today');
  return to;
}
