# [ScotDance.app](https://scotdance.app)

> From the warm-up to the awards.

Browse Highland dance competitions, favourite your dancers, and see results as they happen. Free, anywhere in the world: in any web browser, or from the [App Store](https://apps.apple.com/us/app/scotdance/id1386475626) and [Google Play](https://play.google.com/store/apps/details?id=info.mismith.scotdance).

**For families**

- **Favourite your dancers.** Your own, or your whole studio, at a glance on Home.
- **Know when they’re on.** Their platform, dancing order, and session, straight from the organisers’ schedule.
- **Results as they happen.** Placings show up as soon as they’re entered, even when you can’t be there.
- **Every result, on record.** All their placings, season after season.

**For organisers**

Run the day without the paper. Build the schedule, import your dancers, and post results as they’re announced. It keeps every result on record for later. Free, for any competition: [add yours](https://scotdance.app/competitions/add).

Independent, not-for-profit and volunteer-run. Built by a Highland dance family, for Highland dance families. More on the [About page](https://scotdance.app/about).

## Dev

The app lives in `web/` (Vue 3 + Vite), the Cloud Functions in `functions/`, and the native shells (Capacitor) at the root. Use the Node version in `.nvmrc`.

Firebase opens every web function (callables and HTTP) to the internet by itself, so check the caller inside each one. `functions/src/access.test.ts` calls them all signed out, and one meant for strangers carries the label `'signed-out': 'allowed'`.

Command | Description
--- | ---
`npm i` (in the root, `web/` and `functions/`) | install dependencies
`npm run local` (in `web/`) | serve the app at http://localhost:5273 with the Firebase emulators, Typesense (Docker) and hot reloading
`npm test` (in `web/`) | run the unit tests
`npm run e2e` (in `web/`) | run the Playwright tests against `npm run local`
`npm run e2e:mcp` (in `web/`) | run the AI assistants' tools (info sheet, schedule, results) against emulators of their own, never production
`npm run lint` / `npm run type-check` (in `web/`) | check the code
`npm run report` (in `web/`) | open the bundle size visualizer
`npm run brand` (in `web/`) | regenerate the icons and splash screens from `resources/`
`npm run build` | build the app and sync it into the native projects
`npm run release` | create version commit and tag in git
`npm run deploy` | deploy `web/dist`, functions and rules to production and push to `main`

See [the v4 release runbook](./docs/v4-release-runbook.md) for local testing gotchas.


## Admin

Links to the admin panels needed to manage this project:

* Database, Users/Auth, Hosting, SSL: [Firebase](https://console.firebase.google.com/u/0/project/firebase-scotdance/database/scotdance/data)
* iOS app: [App Store Connect](https://appstoreconnect.apple.com/apps/1386475626/appstore/ios/version/deliverable)
* Android app: [Google Play Console](https://play.google.com/console/u/1/developers/6715160108161692003/app/4972780107515202457/tracks/production)
* DNS: [Cloudflare](https://dash.cloudflare.com/f9b1ba7aa72b02f28e63a13fd4aa7184/scotdance.app)
* Domain: [Namecheap](https://ap.www.namecheap.com/domains/domaincontrolpanel/scotdance.app)
* Email hosting (alias): [GSuite](https://admin.google.com)
* Email sending/templates: [Postmark](https://account.postmarkapp.com/servers/4370108/overview)
* Live chat: [Crisp](https://app.crisp.chat/website/160e5d08-deea-4187-a21b-39762a904c26/inbox/)
* Search: in the `searchAll` function's memory ([ADR 0025](docs/adr/0025-search-in-memory.md)); the v3 apps' on [Typesense (via Render.com)](https://dashboard.render.com/)
* Native app: [Capacitor](https://capacitorjs.com/), with icons and splash screens from `npm run brand` (in `web/`)
* Error reports: [Sentry](https://murbot.sentry.io/projects/scotdance/) ([what's sent](./docs/errors.md))
* Release notes: [Changelog](./CHANGELOG.md)


## App (Capacitor)

### Combined Release

1. While waiting between/for any of the following steps, write release notes in `CHANGELOG.md`
2. Set the version with `npm run set-version -- 1.2.3` (root `package.json` and the native projects), and match it in `web/package.json` (the app's update prompt reads that one)
3. Build and Deploy to app stores:
    1. Perform steps 1-5 of the Apple App Store instructions
    2. Perform steps 2-8 of the Google Play Store instructions
    3. Once iOS build package is processed, perform step 6 of the App Store instructions
4. Finalize the release via `npm run release`, which consists of:
    1. Commit version change and release notes using the release version as the commit message (e.g. `1.0.0`)
    2. Tag the commit using the release version prepended with `v` (e.g. `v1.0.0`)
5. Deploy to web via `npm run deploy`, which consists of:
    1. Deploy to web via `firebase deploy` (hosting, functions, database rules and storage rules)
    2. Push to `main`
6. Open System admin's [Tools page](https://scotdance.app/admin/tools) and update the version numbers as each app is released/approved

### Apple App Store

* Use Automatic Signing in Xcode, after setting up all certificates and provisioning profiles
* To upload to App Store:

    1. `npm run build`
    2. Open project in Xcode (`npx cap open ios`)
        - Once open, consider running the app in a simulator to ensure everything is working well
    3. In the menu bar, select "Product" > "Archive" (if you can't select it, make sure you are targeting "Any iOS Device")
    4. Click "Distribute App"
    5. Follow the wizard ("Test Flight & App Store", etc.)
    6. In App Store Connect, create a New iOS Version, then complete/fill out all remaining steps/info in form
        - the new build should be processed and ready to be selected shortly (~15 mins)

### Google Play Store

* `fastlane beta` in `android/` builds, signs and uploads a beta (`docs/v4-release-runbook.md` › New beta builds); the keys are in the login keychain (`docs/store-screenshots.md` › Keys).
* To upload to Google Play:

    1. `npm run build`
    2. Open project in Android Studio (`npx cap open android`)
        - Once open, consider running the app in a simulator to ensure everything is working well
    3. In the menu bar, select "Build" > "Generate Signed Bundle / APK…"
    4. Follow the wizard (AAB, "release", etc.)
    5. Open Google Play Console
    6. Create a new Production Release
    7. Select/Drag in `android/app/release/app-release.aab`
    8. Complete all remaining steps/info in form
