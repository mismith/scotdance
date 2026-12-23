import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, getApps } from 'firebase-admin/app';

/*
 * Every web function is open to the internet, so each must check its own caller. This calls every callable
 * signed out and expects a refusal. One that is meant to answer strangers says so where it is defined, with
 * `labels: { 'signed-out': 'allowed' }`; onRequest functions have no signed-in caller, so they all need it.
 */
process.env.GCLOUD_PROJECT = 'demo-access';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'demo-access', storageBucket: 'demo-access' });
// Nothing listens here: a function that reaches for data before checking its caller fails, never reads
process.env.FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9';
globalThis.fetch = async () => {
  throw new Error('Reached the network before checking the caller');
};

type Exported = {
  __endpoint?: { callableTrigger?: object; httpsTrigger?: object; labels?: Record<string, string> };
  run?: (request: object) => unknown;
};
// Loaded only now, so the settings above apply
// eslint-disable-next-line @typescript-eslint/no-require-imports
const functions = Object.entries(require('./index') as Record<string, Exported>);
const open = (fn: Exported) => fn.__endpoint?.labels?.['signed-out'] === 'allowed';

// The database keeps its connection, and so this process, open until told otherwise
after(() => Promise.all(getApps().map((app) => deleteApp(app))));

for (const [name, fn] of functions) {
  if (fn.__endpoint?.httpsTrigger)
    test(`${name} is marked as open to everyone`, () => assert.ok(open(fn)));
  if (fn.__endpoint?.callableTrigger && !open(fn))
    test(`${name} refuses a signed-out caller`, { timeout: 5_000 }, async () => {
      const rawRequest = { headers: { origin: 'https://scotdance.app' } };
      await assert.rejects(
        async () => fn.run!({ data: {}, rawRequest, acceptsStreaming: false }),
        (error: { code?: string; message: string }) => {
          assert.match(String(error.code), /^(unauthenticated|permission-denied)$/, `${error.code}: ${error.message}`);
          return true;
        },
      );
    });
}
test('the functions were found', () =>
  assert.ok(functions.filter(([, fn]) => fn.__endpoint?.callableTrigger).length > 10));
