# ADR-0022: A demo competition, kept in the browser

Status: Live on scotdance.app (2026-12-23)
Date: 2026-12-22

## Context

Every screen in Manage is new in v4, and organisers want to look around before their next competition without
touching a real one. A demo must never show up in search, lists, profiles, alerts, emails, known competitions,
on now, v3 or the classic site, which all read the same database.

## Decisions

### 1. It never leaves the browser

- The demo lives at `/demo`, under an id of its own (`demo-championship`). Everything under that id is
  read and written in the browser's own storage (`web/src/lib/demo/store.ts`), not the database.
- The switch is made where the app already funnels its reads and writes: `lib/offline`, `lib/admin/write`,
  `lib/admin/upload`, `useManagedCompetition` and `useOnNow`. The screens are the real ones.
- So there's nothing of it on the server to leak, clean up or filter out, and no rules or functions change. Listing and
  publishing it work as they really do, and only that person sees it.
- One change can't hold both demo and real paths: `write` refuses it.

### 2. Anyone with an account can use it

- Signed out, it asks them to sign in, as the rest of Manage does. So it has their name on it, and they're ready to run
  a real one.
- When they last opened it is kept on their account (`users/{uid}/demoAt`, once a day), and System admin › Users lists
  who has, latest first. That's all that's sent: nothing they do in it is. Deleting the account clears it.
- It's found where organisers already are: Add a competition, About (For organisers and its questions), and the
  Manage page. No new menu links.
- A strip on every page of it says it's a demo and that only they can see it, ruled off from the page with a purple
  squiggle. Its pages are `noindex`.
- Words only the demo has are underlined with the same squiggle (`DemoOnly`), so it's plain a real one won't say
  them.
- The first time on a device, Manage's front page has a welcome instead of the strip: what it is, three things to try
  (each a tap away) and where to get help. "Got it", or trying one, puts it away for good on that device; starting
  again doesn't bring it back. It's part of the page, not a sheet, so it can't open over another one.
- It's named after whoever's signed in ("Sandra's Demo Championship"), from their account's first name, unless they've
  renamed it. With no usable name, it's "Demo Championship".
- It's held in a town roughly near them, and its dancers are from around there, by the device's time zone, then its
  country. No one is asked for their location, and nothing is looked up.

### 3. It starts afresh each day

- So it's always dancing today, with the morning's results in and a few things left to do. "Start again" does the
  same at any time.

### 4. What needs the server says so

- Inviting admins, linking competitions, organisations, venue search and files on links aren't in the demo. Where
  one would be, a line says what a real competition does.

## Considered

- **A hidden competition on the real database, one per person.** Every list, function, export and old app would need
  to leave it out, for good. One miss puts made-up results in a real search.
- **One shared demo on a separate database.** Safe, but people would see each other's edits, and it needs hosting,
  resetting and a second copy of the rules.

## Costs

- The data (`web/src/lib/demo/data.ts`) is written as the database stores it, so a change to what a competition holds
  may need a change there. `web/e2e/demo.spec.ts` opens the main pages, and fails if the demo sends anything to the
  server.
- Everyone's first load carries only the switch to it. What's in it (`data.ts`) loads when it's opened.
- A new feature in Manage that talks to the server without going through those files has to handle the demo too.
- It doesn't follow someone to another device.
- The apps get it with their next build. Links to `scotdance.app` open in the app, so on a phone with an older app
  `/demo` isn't found.
