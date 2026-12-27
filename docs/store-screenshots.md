# Store screenshots

The App Store and Google Play screenshots are made from the app itself, with
demo data, and live in the projects where fastlane reads them:

- `ios/App/fastlane/screenshots/en-CA/`: iPhone 6.9" (`iphone-*`) and iPad 13" (`ipad-*`)
- `android/fastlane/metadata/android/en-CA/images/phoneScreenshots/`: Play phone

## Remake them

From `web/`:

```bash
npm run store
```

It starts its own emulator stack (on ports offset by 40, beside a dev stack,
with an empty database), seeds the demo (Cowal, made-up dancers), captures each
screen, stops the stack, and renders the art over the files above. About a
minute and a half. Needs Docker (for search), Chrome and ffmpeg, and
`functions/.secret.local` with `RUNTIME_CONFIG={}`.

The art (slots, headlines, colours, props) is in `web/store/shots.ts` and
`web/store/compose.ts`; the screens in `web/store/scenes.ts`; the demo data in
`web/store/demo.ts`. To iterate, keep a stack up with `npm run store:stack`,
then `npm run store` reuses it, and `npm run store:render` redraws the art from
the last captures without the stack.

## Upload them

Each lane uploads the store art and nothing else (no build, no text, no
submission). From `web/`:

```bash
npm run store:upload:ios
```

```bash
npm run store:upload:android
```

- **App Store:** they go on the version being prepared in App Store Connect
  (create the version first), and show when it's released.
- **Google Play:** they replace the listing's phone screenshots, and show once
  Google has reviewed the change.
  A release sends them itself, with its text and the tablet slots
  (`fastlane release` in `android`), so this is only for new art in between.

### Keys

The store keys live in the login keychain, never in a file or a path in this
repo. The lanes and `android/app/build.gradle` read them with `security`:

| Item | Holds |
| --- | --- |
| `scotdance-asc` | the App Store Connect API key, as JSON: `key_id`, `issuer_id` and `key` (the `.p8`'s text) |
| `scotdance-play` | the Google Play service account's JSON key |
| `scotdance-upload-keystore` | the Android upload keystore, base64 |
| `scotdance-upload-key` | the upload key's alias (the account) and password |
| `scotdance-ios-distribution` | the Apple Distribution certificate and its private key, as a `.p12` (no password), base64. The iOS lane makes it the first time and keeps it here |

On a new Mac, from the downloaded files (`-U` replaces an item that's
there), then delete the downloads:

```bash
security add-generic-password -U -s scotdance-asc -a scotdance -w "$(KEY_ID=… ISSUER_ID=… python3 -c 'import json, os, sys; print(json.dumps({"key_id": os.environ["KEY_ID"], "issuer_id": os.environ["ISSUER_ID"], "key": open(sys.argv[1]).read()}))' AuthKey_….p8)"
security add-generic-password -U -s scotdance-play -a scotdance -w "$(python3 -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))))' play-key.json)"
security add-generic-password -U -s scotdance-upload-keystore -a scotdance -w "$(base64 -i scotdance.keystore)"
security add-generic-password -U -s scotdance-upload-key -a scotdance -w
```

The last asks for the keystore's password. Keep a backup of the keystore
outside the repo: the keychain doesn't sync, and without it Google has to
reset the upload key.

`scotdance-ios-distribution` needs no setup: without it, `fastlane beta` in
`ios/App` makes a new distribution certificate with the API key and stores
it. Losing it only costs a new certificate (revoke the old one in Certificates,
Identifiers & Profiles once there are three).

- **App Store Connect API key:** App Store Connect › Users and Access ›
  Integrations › App Store Connect API › Team Keys › +, access **App
  Manager**. Download the `.p8` (only offered once); the Key ID is on its row
  and the Issuer ID above the table.
- **Google Play service account:** in Google Cloud (any project), enable the
  **Google Play Android Developer API**, create a service account and a JSON
  key for it. Then in Play Console › Users and permissions › Invite new users,
  invite the service account's email, with the ScotDance app and **Store
  presence › Edit store listing** and **Release apps to testing tracks**
  permissions (Apply, then Save changes).

fastlane itself: `brew install fastlane`, 2.240 or newer (older ones reject the 6.9" iPhone and 13" iPad sizes). The uploads also run from the repo root.
