# ADR-0007: Linked competitions

Status: Accepted (Murray, 2026-10-11)
Date: 2026-10-10

## Context

Some competitions belong together:

- A **weekend**: a competition on Saturday and another on Sunday.
- A **week**: the annual SDCCS runs six or seven competitions on
  consecutive days.

Families go to several of them. Organisers set each one up, much of it the
same as the others.

They're still separate competitions. Murray (2026-10-10):

- Names, dancers, age groups and dances usually differ, and so does the
  venue, often.
- What's really the same is the **staff**, and sometimes the **venue**.
- Merging the days in families' screens would be too confusing.

On 2026-10-11 he widened what's shared: everything on Details can sync too,
apart from what makes each competition itself (its name, date and
registration number).

So linking does two things:

1. **Families** can see which competitions are linked and jump between
   them. Each competition's pages stay its own.
2. **Organisers** pick one competition as the **primary**. The others take
   its staff and its details, each part switchable. A function keeps those
   parts in step as the primary changes.

This is not:

- **One competition over several days.** That already works: one record,
  one set of results, its days from the schedule ("Day 1 of 2").
- **A series** (ADR 0005). A series is an organisation that competitions
  across a season belong to.

## Decisions

### 1. Links are made, never guessed

Competitions are linked because someone who runs them said so. Two
unrelated competitions in the same city on the same weekend are common
enough that matching on date and place would mislead families
(Principle 3).

### 2. Data

```
/competitionLinks/{linkId} = {
  primary: competitionId,
  competitions: { [competitionId]: true },     // every one linked, the primary too
}
/competitionLinks:of/{competitionId} = linkId           // which link a competition is in
/competitionLinks:sync/{competitionId}/{part} = true    // what it takes from the primary
```

- `part` is one of §3's: `about`, `venue`, `registration`, `links`,
  `visibility`, `organisations` or `staff`.
- A competition is in at most one link (Murray, 2026-10-10).
- `/competitionLinks` is public. It's read whole, as `/organisations` is
  (tens of links, not thousands), so lists and the switcher need no extra
  reads.
- Only functions write any of it, through the `linkCompetitions` callable
  (§5). The rules give the app no write access.

### 3. What can sync

In Manage's order: Details' sections top to bottom, then Staff (Murray,
2026-10-11).

| Part | Switch | What it covers |
|---|---|---|
| `about` | **Description and logo** | `description`, `image` |
| `venue` | **Where** | `venue`, `address`, `location`, `lat`, `lng`, `country`, `region`, `locality` |
| `registration` | **Registration** | `registrationURL`, `registrationStart`, `registrationEnd` |
| `links` | **Links and files** | `links` |
| `visibility` | **Listed and published** | `listed`, `published` |
| `organisations` | **Organisations** | `organisations` |
| `staff` | **Staff** | The whole staff list: judges, pipers, helpers and sponsors, with their photos and details. All of it or none: picking types would be too complicated (Murray, 2026-10-10) |

- **Shared by default** when a competition is linked (Murray, 2026-10-11),
  except what it already has of its own, which it keeps (2026-10-12, §7).
  Each competition switches each part on or off for itself.
  - Listed and published are never empty: missing counts as off. So a hidden
    one joining a listed main one keeps its own (tagged "Own listing") until
    that's switched on, however it was made (Manage writes `false`, Submit
    writes nothing). Murray to confirm, or share it by default instead.
- **Listed and published sync together**, so they can never disagree
  (Details already lists whatever it publishes). The switch says what they
  mean in families' terms, as Details does:
  - "Listed: families can find it in the competitions list."
  - "Published: they can also see its dancers, schedule and results."
- **Never synced:** the name, date and registration number (each day has its
  own); dancers; age groups, categories and dances; platforms; the schedule;
  dancing order; results.
- **Staff is the pool.** Who judges which platform each day stays in that
  competition's own schedule.
- **Later, if wanted:** platforms. Adding a part is a new name in `sync`
  plus its fields; nothing else changes.

### 4. How it syncs (functions)

- **Turning a part on** copies the primary's into the competition, replacing
  what it had. Manage confirms first: "Sunday's 3 staff will be replaced by
  the 4 from SDCCS Pre-Premier Open". Sponsors on its age groups that pointed
  at a replaced staff member are re-pointed to the one with the same name,
  or cleared and listed in the confirmation.
- **Then triggers keep it in step.**
  - `competitionStaffSync` on `competitions:data/{id}/staff/{staffId}`.
  - Every other part, in `competitionDetailsSync` on `competitions/{id}`:
    it checks the changed fields against §3's table. It's a trigger of its
    own, so trouble indexing for search can't hold up the copy.
  - Each one checks whether `id` is a primary and, for every competition
    syncing that part, writes the primary's value. It reads the value fresh
    rather than taking the event's, so events that arrive out of order
    still end up in step.
- **Staff the primary deletes** come off the others' schedules and trophies
  too, as deleting one in Manage does.
- **Championship points move with the judge.** Turning Staff on moves each
  judge's points to the one with the same name in the primary's staff, and
  is refused when someone's points would have no one to go to: Manage says
  who ("Its championship points have marks from Iain Sutherland, who isn't on
  SDCCS Pre-Premier Open's staff").
- **Same keys.** A synced staff member has the same key in every competition,
  so sponsors and schedule judges can point at it. That's safe: staff search
  documents are keyed by competition and staff id (`staffDocId`), and
  appearances by `compId:recordId`.
- **No loops.** Only the primary's changes go out; copies don't sync onward.
  The aggregators run on each copy as on any competition, and write back
  the same `judgeId` / `piperId`.
- **The app can't change a synced part.** A `.validate` on each part's
  fields reads `competitionLinks:sync/{id}/{part}` and refuses writes from
  the app to a part the competition syncs. A delete gets past `.validate`,
  but the app never offers one, and **Sync now** puts it back.
  - Tagging organisations from an organisation's page, or a system admin's
    tagging, goes to the main one when a competition shares Organisations.
- **Publishing the set sends one alert** (Murray, 2026-10-11). Publishing
  the primary publishes every competition that syncs Listed and published.
  ADR 0006's "is live" alert would then come once per competition: 7 at once
  for a family with alerts on for the whole week. Instead each person gets
  one, for the ones they follow or have a dancer in: **7 competitions are
  live, Jul 5–11** · SDCCS Pre-Premier Open and 6 others: dancer lists and
  schedules are up. Tapping it opens the first of them.
  - Each copy's `competitionPublishedChanged` still links its entries to
    people first. Then, instead of alerting, it queues one task for the
    link a minute on, as results do (ADR 0006), and the task sends the
    alerts once every copy is in.
  - "In" is `notifications:live/{id}`: `since` when it went live, `ready`
    once its entries are linked. A task retries while any of the set that
    went live in the last 30 minutes isn't ready (up to 10 minutes, past the
    sync's 9), and leaves out ones that went live earlier: those were
    announced then.
  - Someone with alerts on for just one of them gets the usual alert for it.
- **Turning a part off** keeps the competition's copy, editable again.
- **Changing the primary** re-copies every synced part from the new one,
  after a confirmation.
- **If the primary is deleted or taken out of the link,** the others stop
  syncing and keep what they have. Manage asks for a new primary.
- **Sync now** (Manage) re-copies a competition's synced parts, for anything
  that went astray.

### 5. Who can link (`linkCompetitions` callable)

One callable does it all: link, take out, make primary, and switch parts
on or off.

- **Changing a link** needs you to manage every competition it changes, or
  be a system admin. Otherwise someone could attach their competition to a
  popular one, or push their staff into it.
  - Linking: the one joining and the primary.
  - Choosing the primary: all of them (each one's synced parts are copied
    again from it).
  - A part's switch: each competition whose switch changes.
- **Taking one out** needs that competition, or the primary.
- **Which joins which.** Linking two, the one not yet in a link joins the
  other's; with neither in one, the one you're on becomes the primary.
- A link has at most 14 competitions.
- `competitionDeleted` takes a deleted competition out of its link.

### 6. Families: the switcher

**In a linked competition, its title is the switcher.** The title in the app
bar becomes a button with a chevron; the line under it stays as on any
competition ("Today · Halifax, NS"). It opens the competitions it goes with,
headed by what they are in plain words: **7 competitions, Jul 5–11**. That's
a dropdown on wide screens and a sheet on phones. Each row shows:

- Its date tile and name.
- Today or Tomorrow when it is.
- **Another venue: …** when its venue differs from this one's.
- Your dancers' names, when they're dancing in it.
- A tick on the current one.

It lists names, not only days, because the names differ, and it fits seven
competitions as well as two.

**Picking one keeps your place:**

- A tab stays the same tab, with its query.
- A dancer's page goes to the same person (`dancerId`, via `fetchEntries`)
  if they're entered there. Otherwise it goes to that competition's
  Dancers.
- Anything deeper goes to that tab.

It navigates with `router.replace`, so Back still leaves the competition.

The title's tap-to-scroll-up stays on the status bar and on tapping the
current tab again.

**Also:**

- On Overview the app bar's title only appears once you scroll, so the
  header has the same switcher as a pill beside Alerts: **7 competitions
  ▾**.
- Overview has a section with the same rows, headed **Linked competitions**
  (Murray, 2026-12-30). It lists every one of them, this one too, ticked and
  not a link, joined as lists join them (§8). Up to four are all shown; a
  longer set shows this one and the ones either side, then **All 7**. It
  comes after Your dancers here, before When and where. Its pill sits beside
  Follow (Alerts, once ADR 0008 is built).
  - Before, it was headed **7 competitions, Jul 5–11** and listed only the
    others, so a weekend read "2 competitions" over one row. Murray found
    that confusing, and chose every one listed over a Saturday/Sunday toggle
    (days alone don't say which is the Championship, or where your dancer
    is) and over a heading without a count ("Same weekend").
- **The switcher's words don't say "linked"** (Murray found "4 of 7 linked"
  unclear, 2026-10-10): its pill and its heading say how many competitions
  and when. Overview's section is the one place families read "Linked
  competitions" (his call, 2026-12-30). Organisers read it in Manage, where
  they link them.
- Only competitions the viewer can see appear: listed, or ones they manage.
- Nothing else changes. Each competition's Dancers, Schedule and Results are
  its own.

### 7. Organisers: Manage › Details › Linked competitions

A section before Organisations. Simplified after the first build (Murray,
2026-10-12: "a lot of dynamic copy and two versions of things in each row…
overwhelming"): one list, a tag only where something differs, the switches
one tap away, and no explaining paragraphs.

**Words.** Organisers see **Main** (the primary) and **Shared**: the others
share parts from the main one. Not "synced", which sounds two-way and
technical, nor "copy" or "take". "Shared" always comes with "from …" or "with
the others", since the app's Share button means sending a link.

- **The same on every one of them** (Murray, 2026-12-30):
  - Every competition in the link, in date order, joined as lists join them
    (§8), with a tag only where it differs: **Main** on the main one, **Own
    venue** (or **Own venue and staff**, **Shares some**) on one that keeps a
    part of its own. The one you're on isn't a link; the rest open.
  - **Shared with the others · Everything** on the main one, **Shared from
    the main one · All but Where** on the others. Either opens a sheet with a
    switch per part (§3's order, a short line each). On the main one a switch
    is every other one's at once; one that some keep their own says so
    ("Sunday has its own"). At its foot: "Names, dates and registration
    numbers are always each one's own."
  - **Link a competition**, on the main one: your own competitions, near
    these dates first.
  - Before, the others showed their main competition, then **All 7
    competitions**, which opened to the list: for a weekend, "All 2" over the
    main one already shown.
- **The ··· menu** holds what's rare: Make this the main one, Share again
  now, Take out of the link.
- **Linking never replaces anything** (Murray, 2026-10-12). The one joining
  shares everything from the main one except what it already has of its own,
  which it keeps, said as tags ("Its own venue"). **Choose what's shared**
  opens the switches for anyone who wants otherwise; turning on a part it has
  says what's replaced. Later, switching a part on asks first.
- **Shared parts on the others are locked in place** (Murray, 2026-10-12,
  canvas "Making shared obvious", option 1). Each field keeps its place and
  label, its value readable, on a grey fill with a lock where you'd edit;
  switches show a lock in the thumb, and Staff a lock where Add would be.
  Tapping anything locked opens one sheet: "Shared from SDCCS Pre-Premier
  Open", what that means, **Open SDCCS Pre-Premier Open** and **Stop sharing
  its …** (keeping what's there). One link heads Details and Staff: **Shared
  from SDCCS Pre-Premier Open ›**. The name, date and registration number stay
  fields. Greying fields out was set aside: it shows which, but not why, and
  is hard to read.
- **Offered where it's missing.** A Staff page that keeps its own offers
  **Use its staff**; Where offers **Use SDCCS Pre-Premier Open's venue**.
  Each is that part's switch, and asks before replacing.

For SDCCS: set up the first competition, link the other six to it; each
shares everything it hasn't got. A day at a different venue keeps its own.

### 8. Linked competitions in lists

A list should show at a glance which competitions go together: a weekend
pair should look like a pair (Murray, 2026-10-11). A mark on each tile only
says that a competition has partners, not which ones, so lists group them.

**A blue bar between their date tiles** (Murray, 2026-12-30). A group's
rows sit together, their date tiles joined by a bar thick enough to see at a
glance, with no hairline between them. Each competition keeps its own row,
with its own tile, name, dancers and tap target. The same bar joins them
wherever they're listed: the lists, Overview's Linked competitions (§6), and
Manage (§7).

- It began as a thin line through the tiles (Murray chose it, 2026-10-11),
  which he later found "too easy to miss".
- A link symbol between the tiles was as thin as the line. The same symbol
  on a blue dot says what it is, but was "too much".

**Where they go** is decided by one pure function, `orderLinked(items)`,
with tests. It makes the order the same everywhere and easy to scan by date:

1. **Date order, then name**, as lists are now.
2. **A group stays together, at its first day**, its own competitions in
   date order.
3. **On a group's first day, other competitions go above it; on its last day
   and after, below it.** For a weekend pair, which is most groups, every row
   stays in date order: nothing moves.
4. **Something on a middle day** (only a group of 3 days or more has one)
   **goes straight after the group.** It's the one case that leaves date
   order, and its tile still shows its own date.
5. **Two groups starting the same day** don't mix: each stays together, and
   the one whose first competition comes first by name goes first.
6. **Sections** (Today, then months): a group sits in the section of its
   first day, or in Today while any of its days is today.
7. **When some are hidden** (past ones in Upcoming, a filter, search), the
   ones left are grouped the same way. One left alone gets a line naming the
   others: "With Maritime Open, Sun 4", or "With 6 others, Jul 5–11". The
   same line shows wherever a competition appears on its own (Home's Coming
   up, a judge's or dancer's list).
8. **Search**, ordered by how well each matches, pulls a group's matches
   together at the best match's place.

The calendar's grid keeps its own dots, which count the competitions on each
day.

**Also mocked up (2026-10-11):**

- **Each group in its own card, labelled** "2 competitions, Jul 3–4". Says
  it in words, but the list breaks into many small cards.
- **One row that opens**: a group is one row with its dates, which opens to
  its competitions. Shortest, but each competition is a tap further away.

**Marks on the tile, set aside (2026-10-10 and 11):** they say a
competition has partners, but not which ones.

- **A grey tile stacked behind**: too subtle, and it can read as a
  rendering glitch.
- **A tile fanned behind in Saltire blue**: loud on every linked row of a
  long list.
- **A folded corner in Saltire blue**: it says "more" rather than "one of a
  set", so it still needs words.
- **Segments inside the tile's foot**: cramped against the weekday.
- **A capsule under the tile that splits into segments, then turns to
  dots** (like Apple Calendar's month view): two looks for one thing.
- **Dots that show this one's position, windowed past 7**: too much to take
  in.
- **Up to 5 dots, then four and a plus**: simple, but in a list you still
  can't tell which competitions go together.
- **Not a chain icon**: the link icon already means a web link everywhere in
  the app, and the copy and layers icons are taken too.

## Considered

- **Duplicate a competition** (2026-10-09). A copy goes its own way, and
  every later fix has to be made in both.
- **One weekend in families' screens** (2026-10-09): a dancer's whole
  weekend on one page, the schedule running on into tomorrow, results from
  both days together. Set aside 2026-10-10: the days are different enough
  that merging them would confuse.
- **Manage the weekend once** (2026-10-09): one list per section, with day
  chips on each item. Set aside with the above. Most of the setup differs
  from day to day, so it would mostly show differences.
- **Two-way sync**, where any linked competition's change goes to all of
  them. Two people changing two days at once would conflict, with no clear
  winner. A primary makes it plain where to change things.
- **A Sat | Sun toggle under the app bar** (Take 1). It doesn't fit seven
  competitions, and days alone don't say which competition is which.

## Not now

- Syncing platforms.
- Submitting several days at once, linked on approval.
- Making next year's competition from this year's: a one-way copy, its own
  feature.
- Live alerts across linked competitions. In-app alerts follow only the
  competition that's on today, so Saturday's results posted on Sunday
  morning don't alert.

## Consequences

- Deploy:
  - Rules: `/competitionLinks*`, plus the `.validate`s on staff and on each
    part's fields.
  - Functions: `linkCompetitions`, `competitionStaffSync`, the parts in the
    competition update trigger, `competitionDeleted`, and the set's
    published alert.
- v3's admin can't change a synced part on a competition that syncs it: it
  gets permission denied. v3's admin goes at cutover.
- Publishing the primary publishes the others that sync Listed and
  published, dancer lists and all. A day that isn't ready switches its own
  off first.
- A synced judge appears on every linked competition in their profile,
  since they're on each one's staff.

## Build order

1. Links: data, the callable, Manage's Linked competitions (no sync yet).
2. The switcher, and Overview's Linked competitions.
3. Staff sync: the copy, the trigger, the rules, Staff read-only on the
   others.
4. Details sync: the other parts, Details read-only where synced, and one
   alert when the set publishes.
