// What's missing from a competition, before and after it: the rules behind
// Manage's Overview and the check emails (functions/src/healthChecks.ts, ADR 0023).
import { danceLabel, groupHasOverall, groupLabel, trophyEventLabel } from "./labels";
import { CALLBACKS, OVERALL, isPlaceholderId, parsePlacings } from "./placings";
import {
  entriesOf,
  pointsOf,
  resultsOf,
  type RawCategory,
  type RawDance,
  type RawData,
  type RawGroup,
  type RawInfo,
  type RawStaff,
  type WithId,
} from "./plans/types";
import { compareKeys } from "./util";

/** The organiser's order: unordered ones last, ties by when they were added. */
const byOrder = (a: { id: string; _order?: number }, b: { id: string; _order?: number }) => {
  const [x, y] = [a._order ?? Infinity, b._order ?? Infinity];
  return x === y ? compareKeys(a.id, b.id) : x - y;
};

type Group = WithId<RawGroup> & { category?: RawCategory };

/** Age groups in the organiser's order, each with its category. */
function groupsOf(data: RawData): Group[] {
  const categories = new Map(entriesOf(data.categories).map((c) => [c.id, c]));
  return entriesOf(data.groups)
    .sort(byOrder)
    .map((g) => ({ ...g, category: categories.get(g.categoryId ?? "") }));
}

const dancesOf = (data: RawData, groupId: string): Array<WithId<RawDance>> =>
  entriesOf(data.dances)
    .filter((d) => d.groupIds?.[groupId])
    .sort(byOrder);

// --- Results

/** A result, by where it's entered: an age group's or trophy event's id, then a dance's (or callbacks or overall). */
export interface ResultRef {
  groupId: string;
  danceId: string;
}

/** Whether one list of placings, or its judges' points, has a "?" stand-in to fix. */
export function hasStandIn(data: RawData, { groupId, danceId }: ResultRef): boolean {
  const placed = resultsOf(data)[groupId]?.[danceId];
  if (parsePlacings(placed).entries.some((e) => isPlaceholderId(e.id))) return true;
  const points = pointsOf(data)[groupId]?.[danceId];
  if (!points || typeof points !== "object") return false;
  return Object.values(points).some(
    (ids) => Array.isArray(ids) && ids.some((id) => isPlaceholderId(String(id))),
  );
}

/** Every result with a "?" stand-in (a number missed on the day), in Manage's order. */
export function standIns(data: RawData): ResultRef[] {
  const rows = [
    ...groupsOf(data).flatMap((g) =>
      [
        CALLBACKS,
        ...dancesOf(data, g.id).map((d) => d.id),
        ...(groupHasOverall(g) ? [OVERALL] : []),
      ].map((danceId) => ({ groupId: g.id, danceId })),
    ),
    ...entriesOf(data.trophyEvents)
      .sort(byOrder)
      .flatMap((a) =>
        (a.danceId ? [CALLBACKS, OVERALL] : [OVERALL]).map((danceId) => ({
          groupId: a.id,
          danceId,
        })),
      ),
  ];
  return rows.filter((r) => hasStandIn(data, r));
}

/** Entered, or marked as having none. */
const settled = (raw: string[] | false | null | undefined) =>
  raw === false || parsePlacings(raw).entries.length > 0;

export interface ResultToFinish {
  /** `stand-in`: a "?" to match; `dance`: nothing entered for it; `group`: nothing entered for any of its dances; `all`: nothing at all. */
  kind: "stand-in" | "dance" | "group" | "all";
  /** The place in words, e.g. "Premier 12 & Under 14: Sword Dance (4)" (empty for `all`). */
  label: string;
  /** Where in Manage › Results: empty for `all`. */
  groupId?: string;
  danceId?: string;
}

/**
 * What's left to do in the results once it's over: the "?" stand-ins, and
 * the age groups with dancers that have dances with nothing entered. An
 * Overall or callbacks with nothing isn't counted (many never give one), nor
 * is a trophy event. Nothing when the Results tab is hidden, or nobody was entered.
 */
export function resultsToFinish(data: RawData): ResultToFinish[] {
  if (data.results === false) return [];
  const entered = new Set(entriesOf(data.dancers).map((d) => d.groupId));
  const groups = groupsOf(data).filter((g) => entered.has(g.id));
  if (!groups.length) return [];
  const results = resultsOf(data);
  if (!Object.values(results).some((rows) => Object.values(rows ?? {}).some(settled)))
    return [{ kind: "all", label: "" }];

  const dances = new Map(entriesOf(data.dances).map((d) => [d.id, d]));
  const named = new Map(groupsOf(data).map((g) => [g.id, groupLabel(g, g.category)]));
  const trophies = new Map(entriesOf(data.trophyEvents).map((a) => [a.id, a]));
  const rowLabel = (danceId: string) =>
    danceId === CALLBACKS
      ? "Callbacks"
      : danceId === OVERALL
        ? "Overall"
        : danceLabel(dances.get(danceId) ?? {});
  const label = ({ groupId, danceId }: ResultRef) => {
    const trophy = trophies.get(groupId);
    if (trophy)
      return danceId === CALLBACKS
        ? `${trophyEventLabel(trophy)}: Callbacks`
        : trophyEventLabel(trophy);
    return `${named.get(groupId)}: ${rowLabel(danceId)}`;
  };

  return [
    ...standIns(data).map((r) => ({ kind: "stand-in" as const, label: label(r), ...r })),
    ...groups.flatMap((g): ResultToFinish[] => {
      const rows = results[g.id] ?? {};
      if (!Object.values(rows).some(settled))
        return [{ kind: "group", label: named.get(g.id)!, groupId: g.id }];
      return dancesOf(data, g.id)
        .filter((d) => !settled(rows[d.id]))
        .map((d) => ({
          kind: "dance",
          label: label({ groupId: g.id, danceId: d.id }),
          groupId: g.id,
          danceId: d.id,
        }));
    }),
  ];
}

// --- Before it

/** Staff who judge (sponsors, volunteers and pipers are staff too). */
export const countStaff = (staff: Record<string, RawStaff> | null | undefined, type: string) =>
  entriesOf(staff).filter((s) => s.type === type).length;

export interface SetupToFinish {
  /** Not listed, so families can't find it. */
  unlisted: boolean;
  /** No judges on it yet. */
  judges: boolean;
  /** No piper either: only said alongside missing judges, as many never list one. */
  piper: boolean;
}

/**
 * What's worth checking a couple of weeks before. `shared` is what it takes
 * from its linked main competition, which can only be fixed there.
 */
export function setupToFinish(
  info: Pick<RawInfo, "listed">,
  staff: Record<string, RawStaff> | null | undefined,
  shared: { visibility?: boolean; staff?: boolean } = {},
): SetupToFinish {
  const judges = !shared.staff && !countStaff(staff, "Judge");
  return {
    unlisted: !shared.visibility && info.listed !== true,
    judges,
    piper: judges && !countStaff(staff, "Piper"),
  };
}

// --- When

/** From two weeks before, until it's too close to be useful. */
export const BEFORE = { from: 14, until: 3 };
/** From two days after its last day (time to finish them unprompted), for a week. */
export const AFTER = { from: 2, until: 9 };
/** A competition added less than this many days ago is left alone: they're still setting it up. */
export const SETTLING_DAYS = 7;

/** Whole days from one YYYY-MM-DD to another (negative when it's earlier). */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** "2 weeks", "a week", "5 days". */
export const daysInWords = (days: number) =>
  days === 14 ? "2 weeks" : days === 7 ? "a week" : `${days} days`;

/**
 * Its last day, given its first and its schedule days' stored dates in order
 * (null for one without): a day without a date follows on from the first, and
 * a stray date nowhere near doesn't stretch it, as the app reads them
 * (web/src/lib/dancerDay.ts).
 */
export function lastDay(first: string, scheduleDays: Array<string | null> = []): string {
  const spans = scheduleDays.map((day, i) => {
    const own = day ? daysBetween(first, day) : NaN;
    return own >= 0 && own <= 14 ? own : i;
  });
  return new Date(Date.parse(`${first}T00:00:00Z`) + Math.max(0, ...spans) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
