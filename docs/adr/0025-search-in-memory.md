# ADR-0025: Search runs inside the function, not on a search server

Status: Live since 2026-12-29. v3's search stays on Typesense until the v3 apps go
Date: 2026-12-29

## Context

Search ran on Typesense on Render: a paid server and disk, a restart that means a minute without search, and upgrades
that need an evening. It held every entry (about 119,000), but `searchAll` shows people, and the database already keeps
one line for each: `dancers:index` (about 7,900), `judges:index`, and `pipers:index`. With the competitions, that's about
1.5 MB.

A free Google server was turned down: its public address is billed, and looking after it would be ours.

## Decisions

### 1. `searchAll` searches in memory

- Each instance reads the indexes and competitions once (`memorySearch.ts`), and the database sends it what changes
  after that (`utility/live.ts`).
- An instance is frozen between requests, and its connection can die unnoticed. So once a minute it asks the database
  something small, outside what it keeps (the SDK answers for those from memory). No answer in 1.5 seconds means a new
  connection, which catches up by downloading only what's different.
- Answers keep the shape Typesense gave, which the apps in the stores read.
- Competitions that aren't public are searched only for those who manage them, from their entries.

### 2. Our own matching

- `utility/wordSearch.ts`: every word asked for must begin one of a name's words. Typos count only when nothing matches
  as typed, and words are left off the end only when nothing of any kind matches them all, so a dancer's name doesn't bring up venues.
- Two typos are allowed in a long word, and one in a short word if there are others to go by.
- Libraries were tried on 1,554 real-shaped names, 250 tries of each kind of slip. Ours has the right dancer in the first
  three 98 to 100% of the time. Fuse.js matches that on typos but finds almost nobody surname first (its token search does,
  and does a little worse on typos). MiniSearch and uFuzzy miss many typos, fuzzysort nearly all of them, and Orama many
  typos in a word still being typed.
- Ties go to the dancer in more competitions, and to competitions coming up.

### 3. v3 stays on Typesense until it goes

`searchDancers` gives v3 each entry's number and age group, which the indexes don't have.

## When the v3 apps go

1. Delete `searchDancers`, `reindexDancers`, `reindexCompetitions`, `reindexJudges`, and `reindexPipers` by hand: a push
   won't delete a function.
2. Take out the Typesense indexing in the triggers, System admin › Tools › Search, `utility/typesense.ts`,
   `Dockerfile.typesense`, `render.yaml`, the package, and Typesense in CI and `npm run local`.
3. Take `typesense` out of `RUNTIME_CONFIG`, then delete the service on Render.

## Going back

Until then every Typesense index is still kept up to date, so reverting the commit is enough.
