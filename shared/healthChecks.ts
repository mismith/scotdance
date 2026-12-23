// What's still to do on a competition. `checkCompetition` finds all of it, once,
// for both of its readers: Manage's Overview shows it, and the check emails
// (functions/src/healthChecks.ts, ADR 0023) pick the parts worth an email. A new
// check goes there, never in one of them.
import { danceLabel, groupHasOverall, namer } from "./labels";
import {
  CALLBACKS,
  OVERALL,
  danceState,
  isPlaceholderId,
  parsePlacings,
  type DanceState,
} from "./placings";
import {
  entriesOf,
  pointsOf,
  resultsOf,
  type RawData,
  type RawInfo,
  type RawTrophyEvent,
} from "./plans/types";
import { compareKeys } from "./util";

/** The organiser's order: unordered ones last, ties by when they were added. */
const byOrder = (a: { id: string; _order?: number }, b: { id: string; _order?: number }) => {
  const [x, y] = [a._order ?? Infinity, b._order ?? Infinity];
  return x === y ? compareKeys(a.id, b.id) : x - y;
};

// --- What there is to enter

/** What an age group enters, in order: callbacks, its dances, then Overall (not Primary). */
export const resultRows = (
  group: { category?: { name?: string } | null },
  dances: Array<{ id: string; label: string }>,
) => [
  { id: CALLBACKS, label: "Callbacks" },
  ...dances.map(({ id, label }) => ({ id, label })),
  ...(groupHasOverall(group) ? [{ id: OVERALL, label: "Overall" }] : []),
];

/**
 * What a trophy event enters, in order: a danced one's callbacks and its
 * dance (`label`), as an age group's; otherwise its one list of placings.
 * Its placings are stored as its Overall either way.
 */
export const trophyEventRows = (a: Pick<RawTrophyEvent, "danceId">, label?: string) =>
  a.danceId
    ? [
        { id: CALLBACKS, label: "Callbacks" },
        { id: OVERALL, label: label || "Placings" },
      ]
    : [{ id: OVERALL, label: "Placings" }];

/** A result, by where it's entered: an age group's or trophy event's id, then a dance's (or callbacks or overall). */
export interface ResultRef {
  groupId: string;
  danceId: string;
}

/** Whether one list of placings, or its judges' points, has a "?" stand-in to fix. */
function hasStandIn(data: RawData, { groupId, danceId }: ResultRef): boolean {
  const placed = resultsOf(data)[groupId]?.[danceId];
  if (parsePlacings(placed).entries.some((e) => isPlaceholderId(e.id))) return true;
  const points = pointsOf(data)[groupId]?.[danceId];
  if (!points || typeof points !== "object") return false;
  return Object.values(points).some(
    (ids) => Array.isArray(ids) && ids.some((id) => isPlaceholderId(String(id))),
  );
}

// --- The checks

export interface ResultCheck extends ResultRef {
  state: DanceState;
  /** Has a "?" (a number missed on the day) to match to a dancer. */
  standIn: boolean;
  /** A trophy event's, rather than an age group's. */
  trophyEvent: boolean;
  /** Counts towards every result being in: not a trophy event nobody can win yet. */
  expected: boolean;
}

export interface Checks {
  /** Not listed, so families can't find it. */
  unlisted: boolean;
  noJudges: boolean;
  noPiper: boolean;
  /** Dancers whose age group isn't chosen, or is gone. */
  dancersWithoutGroup: string[];
  groupsWithoutCategory: string[];
  groupsWithoutDances: string[];
  /** Everything there is to enter, in Manage's order. */
  results: ResultCheck[];
  /** The Results tab is off, so none of them are waited on. */
  resultsHidden: boolean;
}

/** Everything still to do, before or after it. Ids are in the organiser's order. */
export function checkCompetition(
  info: Pick<RawInfo, "listed"> | null | undefined,
  data: RawData,
): Checks {
  const categories = new Map(entriesOf(data.categories).map((c) => [c.id, c]));
  const groups = entriesOf(data.groups)
    .sort(byOrder)
    .map((g) => ({ ...g, category: categories.get(g.categoryId ?? "") }));
  const dances = entriesOf(data.dances)
    .sort(byOrder)
    .map((d) => ({ ...d, label: danceLabel(d) }));
  const dancesOf = new Map(groups.map((g) => [g.id, dances.filter((d) => d.groupIds?.[g.id])]));
  const results = resultsOf(data);
  const check = (
    groupId: string,
    danceId: string,
    rest: Pick<ResultCheck, "trophyEvent" | "expected">,
  ): ResultCheck => ({
    groupId,
    danceId,
    state: danceState(results[groupId]?.[danceId]),
    standIn: hasStandIn(data, { groupId, danceId }),
    ...rest,
  });
  const staff = entriesOf(data.staff);

  return {
    unlisted: !info?.listed,
    noJudges: !staff.some((s) => s.type === "Judge"),
    noPiper: !staff.some((s) => s.type === "Piper"),
    dancersWithoutGroup: entriesOf(data.dancers)
      .filter((d) => !dancesOf.has(d.groupId ?? ""))
      .map((d) => d.id),
    groupsWithoutCategory: groups.filter((g) => !g.category).map((g) => g.id),
    groupsWithoutDances: groups.filter((g) => !dancesOf.get(g.id)!.length).map((g) => g.id),
    results: [
      ...groups.flatMap((g) =>
        resultRows(g, dancesOf.get(g.id)!).map((r) =>
          check(g.id, r.id, { trophyEvent: false, expected: true }),
        ),
      ),
      ...entriesOf(data.trophyEvents)
        .sort(byOrder)
        .flatMap((a) => {
          const expected = groups.some((g) => a.groupIds?.[g.id]);
          return trophyEventRows(a).map((r) => check(a.id, r.id, { trophyEvent: true, expected }));
        }),
    ],
    resultsHidden: data.results === false,
  };
}

// --- What the emails pick

/**
 * Two weeks before: only what families notice. `shared` is what it takes
 * from its linked main competition, which can only be fixed there. A missing
 * piper is only said alongside missing judges, as many never list one.
 */
export function setupToFinish(
  checks: Pick<Checks, "unlisted" | "noJudges" | "noPiper">,
  shared: { visibility?: boolean; staff?: boolean } = {},
) {
  const judges = checks.noJudges && !shared.staff;
  return {
    unlisted: checks.unlisted && !shared.visibility,
    judges,
    piper: judges && checks.noPiper,
  };
}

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
 * Once it's over: the "?" stand-ins, and the age groups with dancers that have
 * dances with nothing entered. An Overall, callbacks or trophy event with
 * nothing is left to the Overview, as many never give one.
 */
export function resultsToFinish(
  { results, resultsHidden }: Checks,
  data: RawData,
): ResultToFinish[] {
  const entered = new Set(entriesOf(data.dancers).map((d) => d.groupId));
  const theirs = results.filter((r) => !r.trophyEvent && entered.has(r.groupId));
  if (resultsHidden || !theirs.length) return [];
  if (results.every((r) => r.state === "todo")) return [{ kind: "all", label: "" }];

  const names = namer(data);
  const label = ({ groupId, danceId, trophyEvent }: ResultCheck) => {
    const owner = trophyEvent ? names.trophyEventLabel(groupId) : names.groupLabel(groupId);
    if (trophyEvent && danceId === OVERALL) return owner!;
    const row =
      danceId === CALLBACKS
        ? "Callbacks"
        : danceId === OVERALL
          ? "Overall"
          : names.danceLabel(danceId);
    return `${owner}: ${row}`;
  };
  const started = new Set(theirs.filter((r) => r.state !== "todo").map((r) => r.groupId));

  const missing = theirs.flatMap((r): ResultToFinish[] => {
    const { groupId, danceId } = r;
    // One line for a whole age group, where its first would go.
    if (!started.has(groupId))
      return danceId === CALLBACKS
        ? [{ kind: "group", label: names.groupLabel(groupId)!, groupId }]
        : [];
    return r.state === "todo" && danceId !== CALLBACKS && danceId !== OVERALL
      ? [{ kind: "dance", label: label(r), groupId, danceId }]
      : [];
  });
  return [
    ...results
      .filter((r) => r.standIn)
      .map((r) => ({
        kind: "stand-in" as const,
        label: label(r),
        groupId: r.groupId,
        danceId: r.danceId,
      })),
    ...missing,
  ];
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
