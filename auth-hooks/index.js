const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { onUserDeleted } = require('firebase-functions/v2/identity');
const { queueAccountDeletion } = require('./deletion');
const { deleteConnectAccount } = require('./connectDeletion');

// This hook only queues work; the main codebase signs and delivers it.
const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
const databaseURL = emulator
  ? `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/?ns=scotdance`
  : 'https://scotdance.firebaseio.com';
const app = initializeApp({ databaseURL }, 'entries-auth-deletion');
const namespace = emulator ? 'development' : 'production';

// Google may deliver an event more than once, so everything here is safe to repeat.
// Retries stop after 24 hours. Runs as the same account as the main codebase (triggers.ts).
exports.accountDeleted = onUserDeleted({
  region: 'us-central1', // The CLI otherwise puts Auth triggers in us-east1.
  retry: true,
  maxInstances: 2,
  serviceAccount: 'firebase-scotdance@appspot.gserviceaccount.com',
}, async ({ data: { uid } }) => {
  await queueAccountDeletion(getDatabase(app).ref(namespace), uid);
  if (!emulator) await deleteConnectAccount(uid);
});
