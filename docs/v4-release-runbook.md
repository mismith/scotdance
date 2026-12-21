# v4 release runbook

How the new consumer app (`web/`) gets from this branch to production. Each
phase can be rolled back on its own. See ADR 0001 for the cutover design and
ADR 0003 for the aggregates.

## Where things stand (2026-10-02)

- Phases 0 and 1 are done: `next` is on next.scotdance.app, and production
  has this branch's rules and functions and the backfilled data.
  - Backfills (2026-10-02, Friday evening): map positions 3 updated; dancers
    116,914 entries linked, venues 775, judges 1,615, pipers 543, each re-run
    to `written: 0` and `pruned: 0`; 729 published and 783 listed
    competitions; search indexes rebuilt for competitions (824), judges
    (1,638) and pipers (548). `reindexDancers` left alone.
  - Checked on next.scotdance.app: search (signed in and out), a dancer page
    with results, Follow and unfollow, old favourites carried over, a judge
    page and results signed out. On scotdance.app (v3), signed out: a
    competition's dancers and info.
- Still to check: a dancer search in the v3 app signed in as a non-admin (v3
  needs sign-in for dancer search).
- Next: Phase 2 (real devices), then Phase 3.

## Phase 0: code onto `next`

1. Squash this branch onto `next` (one commit per design round).
2. Push `next`. GitHub Actions deploys **next.scotdance.app** (staging, real data).

## Phase 1: backend on the shared project

`firebase login --reauth` first; run from the repo root.

1. `firebase deploy --only database` (rules).
2. `firebase deploy --only functions` (predeploy lints and builds). They're
   2nd gen on Node 24 since 2026-10-03 (`functions/package.json` `engines`;
   `functions/src/utility/triggers.ts` keeps the 1st gen handler shapes), and
   run as `firebase-scotdance@appspot.gserviceaccount.com` like 1st gen did.
   Function names are the API: the v3 apps call `searchDancers` by name, so
   never rename one. Any local Node from 24 up can deploy.
   `RUNTIME_CONFIG` must hold `typesense.host` / `typesense.api_key` (already
   used by `searchDancers`, so it should exist), and `typesense.search_api_key`
   for the search callables ([typesense-upgrade-runbook.md](typesense-upgrade-runbook.md)). `GOOGLE_GEOCODING_API_KEY`
   must exist in Secret Manager too (`backfillCoords` declares it).
3. Backfills, from next.scotdance.app/admin/tools (signed in as a system admin),
   at a time with no competition running. Each one is safe to re-run; if one
   stops part way, run it again.
   1. `backfillCoords`, `{ dryRun: true }` first, then for real: map positions
      and countries for competitions submitted without a place. Before the
      venues, so they're keyed by town from the start. (The dry run still calls
      Google's geocoder.)
   2. For dancers, then venues, judges and pipers: `backfill…Aggregates`, then
      `backfill…BackPointers`, re-run until it reports `written: 0`. The
      back-pointers aren't optional: Follow reads the `dancerId` / `judgeId` /
      `piperId` they write.
   3. `reindexCompetitionsPublished` ("Published and listed competitions lists"): builds the new `competitions:listed` list, so search finds listed competitions (and their judges and pipers) before they're published
   4. `reindexCompetitions`, `reindexJudges`, `reindexPipers` (Typesense, for `searchAll`)
   5. Run each `backfill…Aggregates` once more: it should report `pruned: 0`
      (an edit made during the first run can leave a stray).
   Run each Aggregates/BackPointers pair back to back, and don't unpublish
   anything meanwhile. Leave `reindexDancers` alone: it empties the collection
   the v3 apps' dancer search reads before rebuilding it.
4. Check next.scotdance.app: search by name and number, a dancer page, Follow,
   a judge page, results on a past competition. Then a dancer search in the v3
   app signed in as a non-admin (its filter values are quoted differently now).

Old favourites (keyed by per-competition dancer ids) are copied to aggregate
ids on first load, so the dancer backfill must finish before people use v4.
The old keys stay, so the v3 app keeps its stars.

## Phase 2: real devices

next.scotdance.app on an iPhone (Safari) and an Android phone: Home with
followed dancers, a competition on the day (`?now=` doesn't work in prod
builds, so use a live or recent one), the More menu, the morphing sheets, the
glass tab bar, Back out of a competition, dark mode, large text.

## Early access (before cutover)

People try v4 only if they choose to; everyone else stays on v3 until the
stores release it. On a phone it replaces the v3 app (same app ID).

- iPhone: a TestFlight public link on an external group, open to anyone, no
  limit. The first build needs TestFlight review. Required: a Beta App
  Description ("The new ScotDance.app, nearly here. Help shape it for Highland
  dance families: share your ideas from the More menu.") and a Feedback Email.
- Android: Play open testing. Anyone with the link, or the "Join the beta" box
  on the Play listing, can join. Set the track's feedback email.
- Web: next.scotdance.app.
- Getting the word out: v3 from 3.15.0 (the change is on `develop`; in the apps
  and on scotdance.app) has a dismissible banner. Each platform shows it once its link
  is set in `production/featureFlags/next-banner/{web,ios,android}` (live, no
  release needed; delete a link to hide it there):
  - `web`: `https://next.scotdance.app` (the banner opens the same page there)
  - `ios`: the TestFlight public link
  - `android`: `https://play.google.com/apps/testing/info.mismith.scotdance`
  - e.g. `firebase database:set /production/featureFlags/next-banner/web --data
    '"https://next.scotdance.app"' --instance scotdance -f`
  - Deploy v3's web with `firebase deploy --only hosting` from `develop`
    (after `npm ci && npm run build:www`, with `.env.local` copied from the
    repo root). Never `npm run deploy` there: it would put v3's rules and
    functions back over v4's.
- Feedback: while the app's version is ahead of `versions/*` (TestFlight, Play
  testing, next.scotdance.app), More (and the sidebar) has "Share your ideas",
  with a dot on More until it's first opened. It opens the Help chat; Crisp
  shows each conversation's version and platform.

### New beta builds

A new build goes to everyone who's joined and anyone who opens the links
later; the links don't change. From the main checkout, on `next`:

1. Bump the patch: `npm run set-version` (no argument adds one), and
   `web/package.json` and its lockfile to match. Play never takes a version
   code twice, and Crisp tells the builds apart by version.
2. `npm run build` at the root.
3. What's new goes in `android/fastlane/metadata/android/en-CA/changelogs/default.txt`
   (both stores read it; Play takes up to 500 characters): what's changed
   is `git log v<last beta>..`. Commit, and tag the bump `v<version>`.
4. iPhone: `fastlane beta` in `ios/App`. It archives, uploads and sends the
   build to Early Access with the notes. It signs with the distribution
   certificate from the login keychain and an App Store profile it fetches
   with the API key, not Xcode's account (a command-line export can't read
   Xcode's sign-in), so it runs from any terminal. A new version waits for
   Beta App Review (usually hours).
5. Android: `fastlane beta` in `android`. It builds the bundle, signs it with
   the upload key and sends it to open testing with the notes. Google
   reviews it; with managed publishing on, it then waits for Publish in
   Publishing overview. Play App Signing re-signs every build, so this is
   only the upload key: if it leaks, reset it in Play Console.

The keys for both are in the login keychain ([store-screenshots.md › Keys](store-screenshots.md#keys)).

## Phase 3: cutover (ADR 0001 checklist)

- [x] Hosting: the `production` target serves `web/dist` like `next` does (done on `next`, where the old app is gone; admin is in the app now, ADR 0004, so there's no `/admin/**` rewrite; old `#/` and `/competitions/:id/admin` links redirect in-app). To go live from `next`: `npm run build`, then `firebase deploy --only hosting:production`
- [x] `capacitor.config.json` `webDir`: `www` → `web/dist` (done on `next`); before a store build, run `npm run build` at the root: it builds `web/` and runs `cap sync` (this also clears any live-reload URL)
- [x] Cache headers: HTML `no-cache`, hashed assets `immutable`, and `ignore` that keeps `/.well-known/` (both targets in `firebase.json`)
- [ ] Rebuild and submit the iOS and Android apps (all plugins are already installed)
  - iOS uses Swift Package Manager now: open `ios/App/App.xcodeproj` (no workspace, no `pod install`)
  - The update prompt compares `web/package.json`'s version with `versions/ios`, `versions/android` and (on the web) `versions/web` in the database; `set-version.js` only bumps the root and native versions, so bump `web/package.json` to match. Each beta build bumps the patch (4.0.10 now, Android versionCode 4000010), and the store release is the last beta's version. Release each store's version by hand (App Store: "Manually release this version"; Play: managed publishing), then set that platform's version to it in System admin › Tools straight away: earlier, everyone on the old app is told to update to something they can't get yet; later, people who got it still see "Share your ideas" (the app counts as early while it's ahead of `versions/*`). `versions/web` sets itself: the `production` hosting target's postdeploy runs `publish-web-version.js`
  - Vite reads env files from `web/`, not the repo root: create `web/.env.local` with `VITE_GOOGLE_MAPS_API_KEY` before a local store build, or the apps ship without venue search. The key's referrer restrictions need the app origins too (`capacitor://localhost` on iOS, `https://localhost` on Android)
  - App Store header (iOS 27's product page header, `docs/store-screenshots.md`): once 3.15.0 is live and the version being prepared matches `package.json`'s, `npm run store:header` (about 13 minutes), then `npm run store:upload:ios` puts the screenshots and the header loop on it. Check it in the version's Header and Search Results › Preview (iPhone and iPad, both orientations) before submitting
  - App Store Connect, once the 4.x version exists (age ratings are read-only until then; due 2027-01-15): App Information › Age Ratings asks four new questions: Social Media **No** (no feed that spreads people's posts), Shared Location **No** (Nearby uses location on the phone only), Dating and Relationships **None**; "Social Media Disabled for Users Under 13" only applies with Social Media on. Also point the Privacy Policy URL (a version-level field) at the policies page, not `https://scotdance.app`
  - Smoke test on a device: splash hides, status bar follows dark mode, Android Back closes sheets, airplane mode opens the last saved data
  - Saved passwords with Face ID or a fingerprint: the iOS app has the Associated Domains entitlement (`webcredentials:scotdance.app`) and the Android app an `asset_statements` link, so the sign-in sheet offers people's saved scotdance.app passwords. Both need `/.well-known/` on scotdance.app: live since 2026-10-02, deployed from `develop` so it's there before the apps ship. `assetlinks.json` already has the Play app-signing SHA-256 (Play Console › Protected with Play; re-check it if the signing key ever changes). If Xcode's automatic signing can't add Associated Domains to the App ID, turn it on at developer.apple.com
- [x] "Manage competitions" in v4 opens `/manage` in the app
- [ ] Organiser dry run on next.scotdance.app: submit, approve (sends a real email), invite a second admin, import an Excel sheet, enter results on a phone
- [ ] Google Maps key has the Places API enabled (venue search in Manage › Details), with a daily quota cap: the key ships in the app, so referrer limits alone can't stop someone reusing it
- [ ] Privacy page mentions the private colour picks
- [x] Crawlers: Cloudflare (scotdance.app › Security rules) challenges visitors to competition and dancer pages, except from Canada, Australia, the US, the UK and New Zealand (99% of real use) and South Africa. Added 2026-12-21 as "Challenge crawlers on competition and dancer pages", a **Managed Challenge**, so people get through and scripts mostly don't:

  ```
  http.host in {"scotdance.app" "www.scotdance.app"} and not ip.src.country in {"CA" "AU" "US" "GB" "NZ" "ZA"} and not cf.client.bot and (starts_with(http.request.uri.path, "/competitions/") or starts_with(http.request.uri.path, "/dancers/"))
  ```

  - Why: a crawler opened about 76,000 pages on next.scotdance.app from Singapore in four weeks ([analytics.md › Crawlers](analytics.md#crawlers)). v3's pages are all after a `#`, which Cloudflare never sees, so the rule does next to nothing until v4 is on scotdance.app
  - After the cutover, look at the rule's events, and open a dancer page through a VPN outside those countries: it should check, then load
  - If a country's dancers start using the app, add its code to the list
  - Leave Bot Fight Mode off: it can't skip a path, and AI assistants (`/mcp`, `/oauth`) are bots
  - It doesn't cover next.scotdance.app (DNS only, not through Cloudflare), the `*.web.app` addresses, or reading the database directly. Only App Check enforcement covers that last one, once v3 is retired
- [x] The old site stays at classic.scotdance.app for a few months, for organisers who'd rather finish a competition where they started it (About's questions link to it). Same database, own hosting site (`scotdance-classic`), never asks to update, hidden from search engines. Deployed 2026-12-21 from the branch `claude/v3-classic-site`; to redeploy, there: `npm ci && npm run build:www` (with `.env.local` from the repo root), then `firebase deploy --config firebase.classic.json --only hosting`. Never without that `--config`: it would replace scotdance.app
  - On launch day, clear the "Nearly here" banner's `web` link (above) or point it at `https://scotdance.app`: the old site shows it too
  - To retire it: delete the hosting site and its Cloudflare DNS record, and the question in About
- [ ] Error reports ([errors.md](errors.md)): `SENTRY_AUTH_TOKEN` in GitHub's secrets and `web/.env.local`, before the store builds. Google's Data safety form has them since 2026-12-21; App Store Connect's (App Privacy › Data Types) wait for release day: they must describe the version that's live, and publishing them is immediate, with no review. When 4.x is released, add **Crash Data** and **Other Diagnostic Data**: used for App Functionality, linked to the user, not for tracking. User ID and Device ID are there already
- [ ] Emails: set `V4_SITE` to `https://scotdance.app` in `functions/src/utility/emailModel.ts` and deploy the functions, so the store apps' and admin@'s emails link to scotdance.app (`postmark/README.md`)

Rollback: `develop` still has the v3 app. Check it out, `npm ci && npm run build:www`, then `firebase deploy --only hosting`. Then set `versions/web` back to v3's (3.14.1) in Tools: the v4 deploy set it to v4's, and v3 would ask everyone on the web to update.

## Local testing gotchas

- `npm run local` (in `web/`) handles the awkward parts: it runs the stack
  on the Node version in `.nvmrc` (24, as in production), one function at a
  time (`--inspect-functions`, so a test run's burst of triggers can't swamp
  it), Typesense from Docker, and Vite on :5273. It needs Docker running
  (OrbStack) and Node 24 installed with nvm.
- `firebase.json` names the database instance (`scotdance`), so the emulator
  applies the rules (and the `date` index the competitions list needs) even
  when the CLI's login has expired.
- `functions/.secret.local` needs `RUNTIME_CONFIG={}`. Without it the emulator
  fetches the real `RUNTIME_CONFIG` from Secret Manager, and invite and
  approval emails really go out through Postmark (to admin@scotdance.app).
- Vite reads env files from `web/`: the Maps key goes in `web/.env.local`
  (venue search in Manage › Details needs it).
- E2E: `npm run e2e` in `web/` against a running `npm run local`
  (`E2E_BASE_URL` / `E2E_EMULATOR_PORT_OFFSET` point it at another stack).

## Organisations and push alerts (if they ship with v4)

Prototype on branch `claude/v4-orgs-push`; design in ADR 0005 (organisations)
and ADR 0006 (push alerts). Done already (2026-10-04): the APNs key is in
Firebase, `GoogleService-Info.plist` is in the iOS app, and its push, Time
Sensitive and background capabilities are on.

Merging to `next` deploys next.scotdance.app (staging, on the real backend),
so the backend goes first, from the branch, after Phase 1's steps:

1. `firebase deploy --only database,storage` (organisations, device tokens,
   the dancers `groupId` index; organisation logos and files).
2. `firebase deploy --only functions` (`createOrganisation`,
   `organisationInvite*`, `organisationDeleted`, the alert triggers, the
   `sendResultAlerts` Cloud Tasks queue and the hourly `morningSummaries`,
   which makes a Cloud Scheduler job). Then enter a test result on a
   published competition you follow and check `sendResultAlerts` ran in the
   functions logs: it's the one part the emulator can't prove (its URL
   lookup and invoker permission).
3. Merge to `next`. The web deploys, and `.github/workflows/postmark.yml`
   pushes the email templates in `postmark/` (the source of truth; it needs
   the `POSTMARK_SERVER_TOKEN` repo secret, the server's API token).
4. System admin › Tools › Alerts › Followers: Rebuild, once.
5. Done 2026-10-06: System admin › Tools › Competitions search, after the
   functions deploy that indexes each competition's organisations. Rebuild it
   again only when the index's fields change.
6. System admin › Organisations › Tag: this season's competitions first.
7. TestFlight / Play internal testing on real phones before the app ships:
   follow a dancer, enter a result in Manage, wait a minute.

Organisation invites link back to the site they were sent from. One sent
before 2026-10-08 links to scotdance.app, which is still v3 and has no
organisations: send its Copy link instead.

## Rejecting submissions

Approve or Reject in System admin › Submissions; a rejection's reply is
emailed by `competitionSubmissionUpdated` with the new
`competition-submission-rejected` template. The backend goes first, from the
branch:

1. `firebase deploy --only database` (a submitter can't send one already
   rejected, or with a reply of its own).
2. `firebase deploy --only functions:competitionSubmissionUpdated`.
3. Merge to `next`: the web deploys and the template is pushed. Then submit a
   competition yourself, reject it with a reply, and check the email arrives
   and the submission says "Emailed".

## Approving submissions as they arrive

A new submission is checked as it arrives (`functions/src/review.ts`): with
nothing to look at, it's approved there and then, and admin@ gets
`competition-submission-auto-approved` with a link to manage it. There's no
undo: anything wrong is fixed in Manage. Otherwise it waits, and says why
(Needs a look, in System admin › Submissions). Registration numbers are tidied
into each association's format by the app as they're typed, with what they'll
be saved as shown beside them (ADR 0010). The server only reads them: one it
can't read means a look.

1. Merge to `next` first: the web (Needs a look) deploys and the new and
   changed templates are pushed, so nothing sends a template Postmark
   doesn't have yet.
2. `firebase deploy --only database` (the index on `competition/date`; a
   submitter can't say it's approved or needs no review).
3. `firebase deploy --only functions:competitionSubmissionCreated,functions:competitionSubmissionUpdated`.
4. The numbers already there were tidied once, on 2026-10-06 (89 of 739,
   after a before-and-after was checked; backup and restore file in
   `~/Sites/@mismith/scotdance-backups/2026-10-06-registration-numbers`).
   - The `competitionRegistrationChanged` trigger that kept them tidy after
     that is gone from the code: it changed numbers without showing anyone.
   - Deleted 2026-10-12, once ADR 0010 was on `next` (with
     `competitionSubmissionCreated` and `competitionSubmissionUpdated`
     redeployed, so a submission's number is kept as sent).
   - Until v3 goes, numbers typed in v3 stay as typed. They're tidied, with
     the preview, the next time someone edits them in Manage.
5. Submit a tidy competition yourself: it should be approved within seconds,
   with both emails.

## Refusing blank submissions

On 2026-10-11 a submission arrived with nothing in its competition, and
admin@ was emailed that it needed a look. Now a new one needs a name, a
YYYY-MM-DD date and a town or city, Submit's Send checks every step, and one
that gets through anyway waits in Needs a look without emailing anyone. The
web went out with the merge to `next`; the backend is two deploys, in either
order:

1. `firebase deploy --only database`. The only rules change since
   2026-10-06's (approving as they arrive) is this one. v3's Submit always
   sends all three (its form requires them), and edits to a submission
   already sent (either admin) aren't held to it.
2. `firebase deploy --only functions:competitionSubmissionCreated`. Done
   2026-10-12, with ADR 0010's deploy.

Don't approve the blank one from 2026-10-11: approval copies its empty
competition into a nameless one. Reject or delete it.

## Linking competitions (ADR 0007)

Built on `ci/linked-competitions`. Nothing changes for anyone until two
competitions are linked, and only their organisers can do that, so the
backend can go first. From the branch:

1. `firebase deploy --only database`: who reads the link data (anyone) and
   writes it (functions only), and the refusals for an app change to a part
   a competition takes from its primary. The rules file is the whole of
   `next`'s plus these: check nothing else is waiting.
2. `firebase deploy --only functions:linkCompetitions,functions:competitionStaffSync,functions:competitionDetailsSync,functions:competitionDeleted,functions:competitionPublishedChanged,functions:sendLinkedPublishedAlerts`.
   `sendLinkedPublishedAlerts` is a Cloud Tasks queue like
   `sendResultAlerts`: link two test competitions you follow, publish the
   primary, and check the functions logs show it ran (the emulator can't
   prove its URL lookup and invoker permission).
3. Merge to `next`.

v3's admin gets "permission denied" changing a synced part on a linked
competition (it has no idea it's linked). Fine until cutover: only v4's
Manage can link.

## Known competitions (ADR 0009)

Built on `claude/known-competitions`. The index is private (signed-in reads,
functions write) and only shows on Add a competition, so the backend goes
first. From the branch:

1. `firebase deploy --only database`: `/knownCompetitions` (signed-in reads,
   indexed on `date`) and the submissions index on `linkedTo`. The rules
   file is the whole of `next`'s plus these: check nothing else is waiting.
2. `firebase deploy --only functions:refreshKnownCompetitions,functions:refreshKnownCompetitionsMonthly,functions:competitionSubmissionCreated,functions:competitionSubmissionUpdated`.
   The last two link a weekend's submissions as the second is approved.
   `refreshKnownCompetitionsMonthly` is a Cloud Scheduler job (07:00 UTC on
   the 1st): check it's listed in the console after the deploy.
3. System admin › Known competitions › Refresh, once: each source should
   say how many it found (about 50 from ScotDance Canada, 40 from ScotDance
   USA and 55 from the RSOBHD in October 2026, counting from 90 days back).
   A source that says what went wrong keeps its last good list.
4. Merge to `next` (the Add a competition changes ship with the web).

## Teams (ADR 0012)

Built on `claude/choreographies-architecture-bc368d`. No rules change: teams
are rows in `dancers`, read as dancers are. The functions go first, so a
team made on `next` gets its dancers linked to their profiles straight away.
From the branch:

1. `firebase deploy --only functions:dancerCreated,functions:dancerUpdated,functions:dancerDeleted,functions:searchDancers,functions:reindexDancers,functions:backfillDancerAggregates,functions:backfillDancerBackPointers,functions:competitionPublishedChanged,functions:notifyFollowersOnResult,functions:sendResultAlerts,functions:morningSummaries,functions:sendMorningSummary,functions:sendLinkedPublishedAlerts,functions:findCombinedNames`.
   The dancer triggers link a team's members (never the team) and index
   them for search; `searchDancers` opens a member's team for v3; the alerts
   reach members' followers; `findCombinedNames` (Dancer cleanup) leaves
   their entries out. Old-style rows behave as before, so nothing
   changes until a team exists. Check `next` holds nothing else unshipped in
   these (`competitionPublishedChanged` and `sendLinkedPublishedAlerts` are
   ADR 0007's too). No reindex or backfill is needed.
2. Merge to `next`.
3. Convert production's old team rows (decision 8). **Done 2026-11-05**:
   1,377 rows made duets, trios and groups, 182 solo routines tidied, and
   6 fixed by hand. The one-off script, its report and the before copies
   and restore file are in `scotdance-backups/2026-11-teams-conversion`
   (README there; the script ran from `575cf6f1`).

## Parked

- Tartans: branch `claude/tartans-parked`, as a future optional side tool.
