# ADR-0021: Two dancers, one name

Status: Live on `next` (2026-12-22)
Date: 2026-12-21

## Context

A dancer's profile is every entry with their name (ADR 0003), so two dancers with one name share a profile, and
people following one get alerts for the other. Nothing on an entry tells them apart for good: age groups meet in
Premier, towns are typed by hand and people move, and registration numbers aren't always there or the same.

What does tell them apart is who else was there. A dancer meets the same rivals for years.

## Decisions

### 1. People say so, a system admin decides

- "Not my Isla" at the foot of a profile asks "Which weren’t your Isla?": tick one that was the other. One is enough.
- It changes nothing. It's kept at `dancers:mixups/{dancerId}/{uid}/{competitionId}` (the account's own) and emailed,
  saying who sent it; a reply to that email goes to them.
- System admin › Shared names lists it. The page sorts every entry into two lists from the ones ticked, the admin
  moves any that are wrong, picks who keeps the profile and its followers, and approves.

### 2. Sorting goes by familiar faces

- An entry goes with whoever has met more of the people in its age group; the rest of the competition breaks ties
  (`utility/familiarFaces.ts`).
- Tried on merged pairs of real dancers, from one entry ticked: 88% of entries right, and every one right for 75% of
  pairs. Different provinces 94% and 81%, the same province 76% and 42%. Hence the admin's check.
- Finding shared names without being told was too noisy to use.

### 3. A split sticks

- `dancers:split/{name} = { main, people, entries }` (system admins only) says whose each entry is. Imports, edits,
  publishing and backfills all follow it, and nothing joins the two up again but the same page.
- A new entry under the name goes to whoever knows its rivals (96 to 99% right in the same trial), and is written
  down. With nothing to go on, it goes to the first dancer and is asked again next time it's saved.
- `dancers:index/{name}` keeps the first dancer's id, so older apps still open someone, and adds `people` for both.

## Left out

- Ages, towns and registration numbers in the sorting; a guess at who might be two people; judges and pipers.
- Splitting without anyone saying so first: open `/admin/shared-names/{dancerId}` for any dancer and move entries by hand.

## Shipped together

- Rules; functions `dancerCreated`, `dancerUpdated`, `dancerDeleted`, `competitionPublishedChanged`,
  `backfillDancerAggregates`, `backfillDancerBackPointers`, `dancerMixupReported`, `reviewNamesakes`,
  `sortNamesakes`; the Postmark template `admin-shared-name`; then web.
