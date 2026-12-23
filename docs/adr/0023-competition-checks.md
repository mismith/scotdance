# ADR-0023: Competition checks, by email

Status: Built, not deployed
Date: 2026-12-23

## Context

Some things are left undone because nobody notices: a competition that was never listed, judges booked after it was
added, a "?" where a number was missed. Of 172 competitions published in a year, 57 still had something to finish in
their results. Manage says so, but only to someone who opens it.

Dancers aren't one of these. They go in moments before (a median of 2 days), so asking earlier would only nag.

## Decisions

### 1. Two emails, only when there's something to do

- **Before**, two weeks ahead: not listed, or no judges. A missing piper is mentioned along with missing judges, never on
  its own. One added less than two weeks ahead is left a week to settle, then skipped if it's under three days away.
- **After**, two days after the last day: "?" stand-ins, and dances or whole age groups (with dancers) that have no
  results. Each links to the exact place. Callbacks, Overalls and trophy events with nothing in aren't counted, as many
  never have any; nor is anything when the Results tab is hidden.
- To every admin, at 9 in the morning where it's held (Toronto's time without coordinates). The hours up to 6pm catch
  up after a failure.
- One look each: a competition that's fine two weeks ahead isn't emailed if that changes later.

### 2. One list of checks, for Manage and the emails

- `checkCompetition` in `shared/healthChecks.ts` finds everything still to do. Manage's Overview and step list show it, and
  the emails pick from it (`setupToFinish`, `resultsToFinish`), so they can't disagree about what's done. A new check
  goes there.
- The emails say less on purpose. An Overall nobody gave, or a dancer without an age group, shows on the Overview but
  isn't worth an email.

### 3. One that's off should be deleted

- The email before says so, and so does the one after when nothing at all was entered. The link lands on Delete this
  competition, which still asks first. Leaving it there clutters the lists.

### 4. Never twice

- `healthChecks:sent/{before|after}/{competitionId}` keeps who has been emailed. It's claimed before sending and given
  back if sending fails, so a retry emails only those who were missed. One run works at a time.
- Linked competitions (ADR 0007) share one email of each, the second after the last of them. What one takes from the
  main one is only mentioned for the main one. Admins only hear about the ones they run.
- An emulator sends nothing: each email is written to `healthChecks:log`.

### 5. One switch

- Settings › Emails › Competition checks, for people who run a competition. It's kept at `users/{uid}/emails/checks`, and
  covers both emails. Each has a link to it.

## Left out

- **Publishing.** Neither email mentions it. Nothing is ever published for an organiser unless they set a time for it.
- **A "mark everything done" button.** "No results" on a dance already says there were none.
