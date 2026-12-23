# ADR-0024: A competition can publish itself, at a time its organisers pick

Status: Built, not live
Date: 2026-12-23

## Context

Organisers finish the dancers and schedule days ahead, then have to remember to publish: usually the night before, at
worst that morning. Publishing makes children's names public, so nothing may do it that an organiser didn't clearly
choose. The v3 apps, the classic site and assistants read and write the same competitions.

## Decisions

### 1. Only at a time someone picked

- Picking a time is the consent. There's no default and no "it's today, so publish it". Without one, a competition stays
  unpublished until someone turns it on, as ever.
- It's part of the Published row in Manage: the words open "When to publish", the switch still publishes now.
- The night before at 8 PM and that morning at 7 AM are one tap, and follow the date if it moves. Any other day and time
  can be typed.
- The rules let a person who runs it set one, on a competition that's listed, unpublished and doesn't take that from its
  linked main one. Assistants can't (ADR 0018): theirs is to publish when asked, not to leave it set.
- Picking one isn't in Undo. Putting back a time that's just gone by would publish it there and then.

### 2. The time is a clock time where it's held

- `competitions/{id}/publishTime` is `night`, `morning` or `YYYY-MM-DDTHH:mm`. The server works out the time zone from its
  place on the map, else `publishZone` (the organiser's device), else Toronto.
- So the app needs no time zone data, and says the same time to everyone.

### 3. It publishes once, and never over someone's head

- `publishCompetitionsOnTime` runs every five minutes, one run at a time. Publishing sets Listed and Published and clears
  the time in one transaction that checks nothing has changed since it looked. With its time gone, it can't happen twice.
- It sets the same fields as the switch, so everything that follows publishing (search, profiles, alerts, linked
  competitions) follows as it always has.
- Publishing or unlisting by hand takes the time off, from any app: a trigger does it for v3 and assistants. So
  unpublishing it later stays that way.
- A time over three hours past is ignored: a mistyped date, or a server that was down, doesn't publish by surprise.
- With no dancers by then, it isn't published.

### 4. It says so

- To everyone: "Dancers and the schedule will be published Friday, July 16 at 8 PM" on its pages, with a button for its
  alerts.
- To its admins, by email: once it's published, or wasn't for want of dancers, and the day before if there are none yet.
- To people with its alerts on: a push where they have one, as before. With no phone signed up they get one email
  instead, so the bell does something on the website too. Only for a competition being published, once each.

## Considered

- **Publishing at noon on the day, for anyone who forgot.** Not theirs to have chosen. A reminder does that job.
- **A scheduled task per competition.** Exact to the second, but each change of date or time means cancelling and making
  another. Checking every five minutes always goes by what's saved now.
- **Emails for the other alerts too.** Results come many times a day, so they need a digest and an off switch.

## Costs

- It can be up to five minutes late.
- People who starred a competition in v3 have its bell on, so with no phone signed up they get that one email.
- Going live, in order: the rules, a push to `main` (the website, and the two Postmark templates go up with it), then
  straight away the functions (`publishCompetitionsOnTime`, `competitionPublishedChanged`, `competitionListedChanged`,
  `sendLinkedPublishedAlerts`), which need the templates to be there.
