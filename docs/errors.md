# Error reports

v4 sends its errors and crashes to Sentry (org `mismith`, project `scotdance`, free Developer plan). Code: `web/src/lib/sentry.ts`, loaded after the app is up, in real builds only and only on scotdance.app, next.scotdance.app and in the apps. `web/src/lib/errors.ts` holds errors until then; `reportError()` there is how anything reports one.

One SDK (`@sentry/capacitor`) covers the web and both apps, native crashes included. It's in the root `package.json` too, so `cap sync` adds its native half.

## What's sent

- The error and where in the code it happened.
- The page's path, and the pages before it. **No query strings.**
- Device, OS, browser, app version, platform.
- The signed-in Firebase uid, so an organiser who hit something can be offered a hand.
- For a save in Manage that fails: which fields, without their ids or what was typed.

Never sent: names or emails, what was tapped, typed or logged, requests, headers, screen recordings. Dropped connections aren't reported: they aren't bugs, and venues have plenty.

If this changes, so do the privacy page (`Policies.vue`), App Store Connect's privacy answers and Google Play's Data safety form.

## Readable errors

Builds are minified, so each build's source maps go to Sentry (then come off disk) when `SENTRY_AUTH_TOKEN` is set: a GitHub Actions secret for next.scotdance.app, and `web/.env.local` for store builds and production deploys. Without it the build works and errors still arrive, only harder to read.
