import { daysUntil } from "./dates";

// When a competition publishes itself (ADR 0024): `publishTime` on its record, only ever set by someone who runs it.
// It's a clock time where the competition is held: `night` (8 PM the night before) and `morning` (7 AM that morning)
// follow its date, and anything else is the day and time itself, "2027-07-16T20:00".

export const PUBLISH_PRESETS = {
  night: { days: -1, clock: "20:00" },
  morning: { days: 0, clock: "07:00" },
} as const;
export type PublishPreset = keyof typeof PUBLISH_PRESETS;

/**
 * A time this long gone does nothing: it isn't published late. So a date mistyped into the past, or one changed long
 * after, never puts dancers' names out at a moment nobody picked.
 */
export const PUBLISH_LATE_MS = 3 * 60 * 60 * 1000;

const CLOCK = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const isPreset = (v: unknown): v is PublishPreset =>
  typeof v === "string" && Object.hasOwn(PUBLISH_PRESETS, v);

const utc = (clock: string): number | null => {
  const m = CLOCK.exec(clock);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi));
  // No rolling Feb 31 over into March.
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.getTime() : null;
};

/**
 * The clock time ("YYYY-MM-DDTHH:mm") a stored publishTime means for a competition held on `day` ("YYYY-MM-DD").
 * Null when it isn't one, or follows a date there isn't.
 */
export function publishClock(publishTime: unknown, day: string | null | undefined): string | null {
  if (!isPreset(publishTime))
    return typeof publishTime === "string" && utc(publishTime) !== null ? publishTime : null;
  if (!day || !DAY.test(day)) return null;
  const { days, clock } = PUBLISH_PRESETS[publishTime];
  const held = utc(`${day}T00:00`);
  if (held === null) return null;
  return `${new Date(held + days * 86_400_000).toISOString().slice(0, 10)}T${clock}`;
}

/** The clock time in `zone` at an instant. */
export function clockIn(at: number, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** The instant a clock time happens in `zone`. One the clocks skip in spring is an hour on. */
export function clockInstant(clock: string, zone: string): number | null {
  const wall = utc(clock);
  if (wall === null) return null;
  const offsetAt = (at: number) => (utc(clockIn(at, zone)) ?? at) - at;
  const first = wall - offsetAt(wall);
  // The offset at the first guess can be the other side of a clock change.
  return wall - offsetAt(first);
}

/** A clock time in words: "Friday, July 16 at 8 PM" (`short`: "Fri, Jul 16 at 8 PM"). */
export function clockText(clock: string, { short = false, locale }: { short?: boolean; locale?: string } = {}): string {
  const at = utc(clock);
  if (at === null) return "";
  const day = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: short ? "short" : "long",
    month: short ? "short" : "long",
    day: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat(locale, { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(at);
  // "8 PM", not "8:00 PM"; a 24-hour clock keeps its "20:00".
  return `${day} at ${/[ap]\.?m/i.test(time) ? time.replace(/[:.]00(?=\D)/, "") : time}`;
}

/** Whether publishing one held on `date` alerts its followers: not an old one, published for its past results. */
export function publishAlerts(date: unknown, now: number): boolean {
  const days = daysUntil(date, now);
  return days != null && days >= -1;
}
