import { initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { app as functionsApp } from 'firebase-functions/v1';
import { inviteTriggers, toCompetition, toOrganisation } from './invites';
import { getOnSendVerificationEmail } from './emailVerification';
import Submissions from './submissions';
import * as Dancers from './dancers';
import * as Competitions from './competitions';
import * as Judges from './judges';
import * as Pipers from './pipers';
import * as Venues from './venues';
import * as Organisations from './organisations';
import * as Notifications from './notifications';
import * as Links from './links';
import * as KnownCompetitions from './knownCompetitions';
import * as Sheets from './sheets';
import { checkProfileViews } from './profileViews';
import { clearPublishTime, runPublishTimes } from './publishTimes';
import { getOnAlertEmail } from './alertEmails';
import { runHealthChecks } from './healthChecks';
import * as Namesakes from './namesakes';
import * as OnNow from './onNow';
import { getOnMemorySearch } from './memorySearch';
import { runBackfillCoords } from './backfillCoords';
import { emulatorPlaceFinder, placeFinder } from './utility/geocode';
import { getOnFindPlace } from './place';
import { getOnFindStrayDancers } from './strayDancers';
import { getOnFindCombinedNames } from './combinedNames';
import { getOnFindCapitals } from './capitals';
import { getOnChange } from './changed';
import { attachUserToCompetition, ensureAdmin } from './utility/competition';
import { isEmulator } from './utility/env';
import { runtimeConfig, geocodingApiKey, toolPassPrivateKey, passSigningKey } from './utility/config';
import { UNLINK_URLS, getOnToolPass, getOnUnlinkTool } from './toolPass';
import { DELETION_URLS, queueAccountDeletion, retryAccountDeletions, sendAccountDeletion, type DeletionTool } from './accountDeletion';
import { getOnEntriesCompetition, getOnEntriesMembership, retryEntriesMemberships, sendEntriesAccountDeletion, retryEntriesAccountDeletions } from './entriesBridge';
import { database, https, request } from './utility/triggers';
import { mcpApp } from './mcp/app';
import * as AssistantConnections from './oauth/callables';
import { sweepChanges } from './mcp/changes';
import { runtime as oauthRuntime } from './oauth/runtime';
import { rtdbStore } from './oauth/store';
import { onUserDeleted } from 'firebase-functions/v2/identity';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { enqueue, TASKS_INVOKER } from './utility/tasks';

// In the emulator, trigger snapshots build their `.ref` from
// `http://{emulator host}/?ns=scotdance` on this same app (see
// setEmulatedAdminApp below). The app's own URL must be that exact string, or
// firebase-admin opens a second database for it and throws "Database
// initialized multiple times".
function databaseURL() {
  if (isEmulator()) return `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/?ns=scotdance`;
  return 'https://scotdance.firebaseio.com';
}
// The bucket holds organisers' uploads (judges' sheets are deleted from here).
const app = initializeApp({ databaseURL: databaseURL(), storageBucket: 'firebase-scotdance.appspot.com' }, 'app');
if (isEmulator()) {
  functionsApp.setEmulatedAdminApp(app);
}

const env = isEmulator() ? 'development' : 'production';
const bucket = () => getStorage(app).bucket();
const appConfig = {
  db: getDatabase(app).ref(env),
  database: database(),
  inviteLimits: getDatabase(app).ref('private:invites'), // outside the environment, so only functions reach it
  name: 'ScotDance.app',
  description: 'Highland dancing event tracker',
  email: 'admin@scotdance.app',
  url: isEmulator() ? 'http://localhost:5273' : 'https://scotdance.app',
};

export const sendVerificationEmail = https({ secrets: [runtimeConfig] }).onCall(
  getOnSendVerificationEmail(getAuth(app), getDatabase(app).ref('private:emailVerification')),
);

const configDatabase = database({ secrets: [runtimeConfig] });

const competitionInvites = inviteTriggers(toCompetition, `/${env}/competitions:data/{competitionId}/invites`, configDatabase, appConfig);
export const competitionInviteCreated = competitionInvites.onCreate;
export const competitionInviteUpdated = competitionInvites.onUpdate;
export const competitionInviteDeleted = competitionInvites.onDelete;

// update_competition and add_competition, Add a competition and Manage › Details put a typed venue on the map from
// its words (place.ts); the emulators never ask Google
const finder = () => (isEmulator() ? emulatorPlaceFinder : placeFinder(() => geocodingApiKey.value()));
const submissions = new Submissions(database({ secrets: [runtimeConfig, geocodingApiKey] }), { ...appConfig, findPlace: finder });
const submissionsHooks = submissions.hook(`/${env}/competitions:submissions`);
export const competitionSubmissionCreated = submissionsHooks.onCreate;
export const competitionSubmissionUpdated = submissionsHooks.onUpdate;

// Organisations: anyone running a competition can start one; its admins
// invite others to help, as a competition's do.
export const createOrganisation = https({ secrets: [runtimeConfig] }).onCall(Organisations.getOnCreate(appConfig.db));
const organisationInvites = inviteTriggers(toOrganisation, `/${env}/organisations:data/{organisationId}/invites`, configDatabase, appConfig);
export const organisationInviteCreated = organisationInvites.onCreate;
export const organisationInviteUpdated = organisationInvites.onUpdate;
export const organisationInviteDeleted = organisationInvites.onDelete;
export const organisationDeleted = appConfig.database.ref(`/${env}/organisations/{organisationId}`)
  .onDelete(Organisations.getOnDelete(appConfig.db));

export const competitionDeleted = appConfig.database.ref(`/${env}/competitions/{competitionId}`)
  .onDelete(async (before, ctx) => {
    const { db } = appConfig;
    const { competitionId } = ctx.params;
    // its judges' sheets' files (the rest of its data goes with the delete)
    await Sheets.deleteCompetitionSheets(env, bucket, competitionId)
      .catch((e) => console.error(`[sheets] ${competitionId}'s files not deleted`, e));
    // out of its link, if it's in one (the others keep what they have)
    await Links.takeOut(db, competitionId);
    // remove lingering permissions links between competitions and users
    const snap = await db.child(`competitions:permissions/${competitionId}`).once('value');
    const permissions = snap.val();
    if (!permissions) return;
    const { users } = permissions;
    if (!users) return;

    const userIds = Object.keys(users);
    await Promise.all(userIds.map((userId) => attachUserToCompetition({
      db,
      userId,
      competitionId,
      value: null,
    })));
  });
// Linked competitions (links.ts): one callable for every change to a link,
// and triggers that keep the others in step with the primary's staff and
// details.
export const linkCompetitions = https().onCall(Links.getOnLink(appConfig.db));

// Manage › Details: where a venue typed (not picked from the search) is, for the map pin (place.ts)
export const findPlace = https({ secrets: [geocodingApiKey] }).onCall(getOnFindPlace(appConfig.db, finder));

// "Sign in with ScotDance.app" for its tools on other projects (Challenge; toolPass.ts, ADR 0015).
export const toolPass = https({ secrets: [toolPassPrivateKey] }).onCall(getOnToolPass(passSigningKey, appConfig.db));
export const entriesCompetition = https().onCall(getOnEntriesCompetition(appConfig.db));
const entriesMembershipUrl = () => isEmulator()
  ? process.env.ENTRIES_MEMBERSHIP_URL || null
  : 'https://us-central1-scotdance-entries.cloudfunctions.net/syncScotDanceMembership';
export const entriesOrganisationMembership = database({ retry: true })
  .ref(`/${env}/organisations:permissions/{organisationId}/users/{uid}`)
  .onWrite(getOnEntriesMembership(appConfig.db, entriesMembershipUrl));
export const retryEntriesMembership = onSchedule({ schedule: 'every 5 minutes' }, async () => {
  const url = entriesMembershipUrl();
  if (url) await retryEntriesMemberships(appConfig.db, url);
});
const entriesAccountDeleteUrl = () => isEmulator()
  ? process.env.ENTRIES_ACCOUNT_DELETE_URL || null
  : 'https://us-central1-scotdance-entries.cloudfunctions.net/deleteScotDanceAccount';
// Deleting an account only queues it for each tool; delivery (below) is durable after the user is gone.
export const accountDeleted = onUserDeleted(
  { retry: true, region: 'us-central1' }, // The CLI otherwise puts Auth triggers in us-east1.
  (event) => queueAccountDeletion(appConfig.db, event.data.uid),
);
export const deliverEntriesAccountDeletion = database({ retry: true })
  .ref(`/${env}/entries:accountDeletions/{uid}`).onCreate(async (_snapshot, ctx) => {
    const url = entriesAccountDeleteUrl();
    if (url) await sendEntriesAccountDeletion(appConfig.db, url, ctx.params.uid);
  });
export const retryEntriesAccountDeletion = onSchedule({ schedule: 'every 5 minutes' }, async () => {
  const url = entriesAccountDeleteUrl();
  if (url) await retryEntriesAccountDeletions(appConfig.db, url);
});
type OtherDeletionTool = Exclude<DeletionTool, 'entries'>;
const toolAccountDeleteUrl = (tool: OtherDeletionTool) => isEmulator()
  ? process.env[`${tool.toUpperCase()}_ACCOUNT_DELETE_URL`] || null
  : DELETION_URLS[tool];
const deliverAccountDeletion = (tool: OtherDeletionTool) => database({ retry: true })
  .ref(`/${env}/${tool}:accountDeletions/{uid}`).onCreate(async (_snapshot, ctx) => {
    const url = toolAccountDeleteUrl(tool);
    if (url) await sendAccountDeletion(tool, appConfig.db, url, ctx.params.uid);
  });
const retryAccountDeletion = (tool: OtherDeletionTool) => onSchedule({ schedule: 'every 5 minutes' }, async () => {
  const url = toolAccountDeleteUrl(tool);
  if (url) await retryAccountDeletions(tool, appConfig.db, url);
});
export const deliverBinderAccountDeletion = deliverAccountDeletion('binder');
export const retryBinderAccountDeletion = retryAccountDeletion('binder');
export const deliverChallengeAccountDeletion = deliverAccountDeletion('challenge');
export const retryChallengeAccountDeletion = retryAccountDeletion('challenge');
export const deliverConnectAccountDeletion = deliverAccountDeletion('connect');
export const retryConnectAccountDeletion = retryAccountDeletion('connect');
// Unlinking one signs them out of it (ADR 0017). In the emulator only a tool
// named in TOOL_UNLINK_URL_<TOOL> (its own emulator) is called.
export const unlinkTool = https().onCall(getOnUnlinkTool(
  appConfig.db,
  (tool) => (isEmulator() ? (process.env[`TOOL_UNLINK_URL_${tool.toUpperCase()}`] || null) : UNLINK_URLS[tool]),
));
// Assistants (Claude, ChatGPT) managing competitions for the person who connects them (ADR 0018). One function
// serves the OAuth server and the MCP endpoint; Hosting rewrites /mcp, /oauth/** and /.well-known/oauth-* to it.
// Its records live under the data namespace, server-only (oauth:*), and it acts as the person through the database
// rules, never the Admin SDK (mcp/session.ts).
oauthRuntime.store = rtdbStore(appConfig.db);
let mcpHandler: ReturnType<typeof mcpApp> | undefined;
export const mcp = request({ timeoutSeconds: 60, memory: '512MiB', secrets: [geocodingApiKey], labels: { 'signed-out': 'allowed' } }).onRequest((req, res) => {
  mcpHandler ??= mcpApp({
    auth: getAuth(app),
    env,
    createOrganisation: Organisations.getOnCreate(appConfig.db),
    findPlace: finder(),
  });
  mcpHandler(req, res);
});
// The /connect page's callables: what an assistant asked for, allow or refuse it, and disconnect one.
export const connectionRequest = https().onCall(AssistantConnections.onConnectionRequest);
export const approveConnection = https().onCall(AssistantConnections.onApproveConnection);
export const endConnection = https().onCall(AssistantConnections.onEndConnection);
// The database keeps records until told otherwise: once a day, clear the sign-in records that have expired and the
// change-log entries (and their per-person index) older than 30 days.
export const sweepAssistants = onSchedule({ schedule: '17 4 * * *', timeZone: 'UTC' }, async () => {
  const swept = await AssistantConnections.sweepExpired();
  const changes = await sweepChanges(appConfig.db);
  console.log(`[assistants] swept ${swept} expired sign-in records and ${changes} old changes`);
});
export const competitionStaffSync =database().ref(`/${env}/competitions:data/{competitionId}/staff/{staffId}`)
  .onWrite(Links.getOnStaffWritten(appConfig.db));
export const competitionDetailsSync = database().ref(`/${env}/competitions/{competitionId}`)
  .onUpdate(Links.getOnCompetitionUpdated(appConfig.db));
// Publishing links the competition's dancers into their public profiles
// (unpublishing unlinks them), which can take a while for a big one.
// Then followers hear it's live: after the sync, which links the entries to
// the dancers they follow (so this isn't a trigger of its own).
const syncDancers = Dancers.getOnSyncCompetition(appConfig.db);
// A linked set's alert waits a minute for the rest of it (5 s in the emulator).
const linkedPublishedSettleSeconds = isEmulator() ? 5 : 60;
// (By email for those with no phone to send it to.)
const alertEmail = getOnAlertEmail(appConfig, () => getAuth(app));
const notifyFollowersOnPublished = Notifications.getOnCompetitionPublished(appConfig.db, app, isEmulator(), (task) => (
  enqueue(app, 'sendLinkedPublishedAlerts', { ...task }, linkedPublishedSettleSeconds)
), alertEmail);
const publishedDatabase = database({ timeoutSeconds: 540, secrets: [runtimeConfig] });
export const competitionPublishedChanged = publishedDatabase.ref(`/${env}/competitions/{competitionId}/published`).onWrite(async (change, ctx) => {
  const { competitionId } = ctx.params;
  const ref = appConfig.db.child(`competitions:published/${competitionId}`);
  const isPublished = change.after.val();
  // Published, however it was: a time it had to publish itself is off, so
  // unpublishing it later sticks (publishTimes.ts).
  if (isPublished) await clearPublishTime(appConfig.db, competitionId);
  if (isPublished) {
    await ref.set(true);
  } else {
    await ref.remove();
  }
  // When it went live, and whether its dancers are in yet: a linked set's
  // alert waits for the rest of the set (notifications.ts).
  const live = Notifications.liveMark(appConfig.db, competitionId);
  const goingLive = isPublished === true && change.before.val() !== true;
  if (goingLive) await live.start();
  else if (isPublished !== true) await live.clear();
  await syncDancers(competitionId);
  if (goingLive) await live.ready();
  await notifyFollowersOnPublished(change, ctx);
});
// Search shows a listed competition (and its judges and pipers) before it's
// published, so it keeps a list of those too.
const listedDatabase = database();
export const competitionListedChanged = listedDatabase.ref(`/${env}/competitions/{competitionId}/listed`).onWrite(async (change, ctx) => {
  const ref = appConfig.db.child(`competitions:listed/${ctx.params.competitionId}`);
  if (change.after.val() === true) await ref.set(true);
  else await ref.remove();
  // Unlisted: nor does it publish itself later.
  if (change.after.val() !== true) await clearPublishTime(appConfig.db, ctx.params.competitionId);
});
// Competitions publish themselves at the time their organiser picked, if they
// picked one, and their admins are emailed (publishTimes.ts, ADR 0024).
export const publishCompetitionsOnTime = onSchedule({ schedule: 'every 5 minutes', timeoutSeconds: 300, secrets: [runtimeConfig] }, async () => {
  await runPublishTimes(appConfig, getAuth(app), isEmulator());
});
// Judges' sheets: a page's file goes when its page does (sheets.ts).
export const competitionSheetsChanged = database().ref(`/${env}/competitions:data/{competitionId}/sheets/{groupId}`)
  .onWrite(Sheets.getOnGroupSheetsWritten(env, bucket));
// When each competition last changed, for the copies the app keeps (see
// changed.ts). Data is stamped entry by entry, so each event carries one
// dancer or one dance's results, never a whole section.
export const competitionDetailsChanged = database().ref(`/${env}/competitions/{competitionId}`)
  .onWrite(getOnChange(appConfig.db, () => 'details'));
export const competitionDataChanged = database().ref(`/${env}/competitions:data/{competitionId}/{section}/{itemId}`)
  .onWrite(getOnChange(appConfig.db, ({ section }) => section));
// Admin-triggered one-off (or re-run) backfill of lat/lng/country on competition
// records that lack them. Geocodes via the Google Geocoding API.
// Pass `{ dryRun: true }` to log proposed writes without persisting.
export const backfillCoords = https({ secrets: [geocodingApiKey], timeoutSeconds: 540, memory: '512MiB' })
  .onCall(async (data, ctx) => {
    await ensureAdmin(ctx, appConfig.db);
    const dryRun = Boolean(data?.dryRun);
    return runBackfillCoords(
      appConfig.db.child('competitions'),
      geocodingApiKey.value(),
      dryRun,
    );
  });

// Known competitions (knownCompetitions.ts): the governing bodies' lists,
// suggested on Add a competition. Read on the 1st of each month, and from
// System admin › Known competitions when a body posts an update.
const knownOptions = { timeoutSeconds: 300, memory: '512MiB' as const };
export const refreshKnownCompetitions = https(knownOptions).onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return KnownCompetitions.refresh(appConfig.db, data?.source);
});
export const refreshKnownCompetitionsMonthly = onSchedule({ schedule: '0 7 1 * *', timeZone: 'UTC', ...knownOptions }, async () => {
  await KnownCompetitions.refresh(appConfig.db);
});

// Rebuilds the published and listed lists (search reads them) from the
// competitions themselves.
export const reindexCompetitionsPublished = https().onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);

  const competitions: Record<string, any> = (await appConfig.db.child('competitions').get()).val() || {};
  const idsWhere = (key: 'published' | 'listed') => Object.fromEntries(
    Object.entries(competitions)
      .filter(([, c]) => c && c[key] === true)
      .map(([competitionId]) => [competitionId, true]),
  );
  const published = idsWhere('published');
  const listed = idsWhere('listed');
  await appConfig.db.update({ 'competitions:published': published, 'competitions:listed': listed });
  return { published: Object.keys(published).length, listed: Object.keys(listed).length };
});

const dancersRef = configDatabase.ref(`/${env}/competitions:data/{competitionId}/dancers/{dancerId}`);
export const dancerCreated = dancersRef.onCreate(Dancers.getOnCreate(appConfig.db));
export const dancerUpdated = dancersRef.onUpdate(Dancers.getOnUpdate(appConfig.db));
export const dancerDeleted = dancersRef.onDelete(Dancers.getOnDelete(appConfig.db));
const configHttps = https({ secrets: [runtimeConfig] });
// Backfills and reindexes read every competition: give them the longest a
// callable may run, and memory for production-sized data.
const adminHttps = https({ secrets: [runtimeConfig], timeoutSeconds: 540, memory: '1GiB' });
export const searchDancers = configHttps.onCall(Dancers.getOnSearch(appConfig.db));
export const reindexDancers = adminHttps.onCall(Dancers.getOnReindex(appConfig.db));
export const backfillDancerAggregates = adminHttps.onCall(
  Dancers.getOnBackfillAggregates(appConfig.db),
);
export const backfillDancerBackPointers = adminHttps.onCall(
  Dancers.getOnBackfillBackPointers(appConfig.db),
);
// Dancers who share a name (namesakes.ts): what people report, and System
// admin › Shared names, which sorts out who's who.
export const dancerMixupReported = configDatabase
  .ref(`/${env}/dancers:mixups/{dancerId}/{uid}`)
  .onCreate(Namesakes.getOnMixupReported(appConfig, getAuth(app)));
export const reviewNamesakes = adminHttps.onCall(Namesakes.getOnReviewNamesakes(appConfig.db));
export const sortNamesakes = adminHttps.onCall(Namesakes.getOnSortNamesakes(appConfig.db));
// System admin › Dancer cleanup: empty and leftover entries in past competitions.
const onFindStrayDancers = getOnFindStrayDancers(appConfig.db);
export const findStrayDancers = adminHttps.onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return onFindStrayDancers();
});
// System admin › Dancer cleanup: whole names typed in First name.
const onFindCombinedNames = getOnFindCombinedNames(appConfig.db);
export const findCombinedNames = adminHttps.onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return onFindCombinedNames();
});
// System admin › Cleanup › Capitals: text typed in capitals, and dotted competition names.
const onFindCapitals = getOnFindCapitals(appConfig.db);
export const findCapitals = adminHttps.onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return onFindCapitals();
});

const competitionsIndexRef = configDatabase.ref(`/${env}/competitions/{competitionId}`);
// One trigger per event, composed: Typesense indexing + venue aggregate.
const venueOnCreate = Venues.getOnCreate(appConfig.db);
const venueOnUpdate = Venues.getOnUpdate(appConfig.db);
const venueOnDelete = Venues.getOnDelete(appConfig.db);
// Listing (or publishing) a competition shows its judges and pipers on their
// profiles; hiding or deleting it takes them off.
const syncJudges = Judges.getOnSyncCompetition(appConfig.db);
const syncPipers = Pipers.getOnSyncCompetition(appConfig.db);
const syncStaff = async (competitionId: string) => {
  await syncJudges(competitionId);
  await syncPipers(competitionId);
};
const shown = (comp: any) => comp?.listed === true || comp?.published === true;
export const competitionIndexCreated = competitionsIndexRef.onCreate(async (snap, ctx) => {
  await Competitions.onCreate(snap, ctx);
  await venueOnCreate(snap, ctx);
  if (shown(snap.val())) await syncStaff(ctx.params.competitionId);
});
export const competitionIndexUpdated = competitionsIndexRef.onUpdate(async (change, ctx) => {
  await Competitions.onUpdate(change, ctx);
  await venueOnUpdate(change, ctx);
  if (shown(change.before.val()) !== shown(change.after.val())) {
    await syncStaff(ctx.params.competitionId);
  }
});
export const competitionIndexDeleted = competitionsIndexRef.onDelete(async (snap, ctx) => {
  await Competitions.onDelete(snap, ctx);
  await venueOnDelete(snap, ctx);
  if (shown(snap.val())) await syncStaff(ctx.params.competitionId);
});
export const reindexCompetitions = adminHttps.onCall(Competitions.getOnReindex(appConfig.db));
export const backfillVenueAggregates = adminHttps.onCall(
  Venues.getOnBackfillAggregates(appConfig.db),
);
export const backfillVenueBackPointers = adminHttps.onCall(
  Venues.getOnBackfillBackPointers(appConfig.db),
);

const judgesRef = configDatabase.ref(`/${env}/competitions:data/{competitionId}/staff/{staffId}`);
export const judgeCreated = judgesRef.onCreate(Judges.getOnCreate(appConfig.db));
export const judgeUpdated = judgesRef.onUpdate(Judges.getOnUpdate(appConfig.db));
export const judgeDeleted = judgesRef.onDelete(Judges.getOnDelete(appConfig.db));
export const reindexJudges = adminHttps.onCall(Judges.getOnReindex(appConfig.db));
export const backfillJudgeAggregates = adminHttps.onCall(
  Judges.getOnBackfillAggregates(appConfig.db),
);
export const backfillJudgeBackPointers = adminHttps.onCall(
  Judges.getOnBackfillBackPointers(appConfig.db),
);

const pipersRef = configDatabase.ref(`/${env}/competitions:data/{competitionId}/staff/{staffId}`);
export const piperCreated = pipersRef.onCreate(Pipers.getOnCreate(appConfig.db));
export const piperUpdated = pipersRef.onUpdate(Pipers.getOnUpdate(appConfig.db));
export const piperDeleted = pipersRef.onDelete(Pipers.getOnDelete(appConfig.db));
export const reindexPipers = adminHttps.onCall(Pipers.getOnReindex(appConfig.db));
export const backfillPiperAggregates = adminHttps.onCall(
  Pipers.getOnBackfillAggregates(appConfig.db),
);
export const backfillPiperBackPointers = adminHttps.onCall(
  Pipers.getOnBackfillBackPointers(appConfig.db),
);

// The v4 apps' search, held in memory (memorySearch.ts), so with room for it.
// v3's searchDancers still asks Typesense.
export const searchAll = https({ memory: '512MiB', labels: { 'signed-out': 'allowed' } })
  .onCall(getOnMemorySearch(appConfig.db));

// Push alerts (see notifications.ts).
// Results: Manage saves every tap, so each save queues a task a minute on (5 s
// in the emulator), which sends only if nothing's changed since.
const resultsSettleSeconds = isEmulator() ? 5 : 60;
export const notifyFollowersOnResult = database()
  .ref(`/${env}/competitions:data/{competitionId}/results/{groupId}/{danceId}`)
  .onWrite(Notifications.getOnResultsWritten(appConfig.db, isEmulator(), (task) => (
    enqueue(app, 'sendResultAlerts', { ...task }, resultsSettleSeconds)
  )));
export const sendResultAlerts = onTaskDispatched<Notifications.SettleTask>({
  retryConfig: { maxAttempts: 3, minBackoffSeconds: 30 },
  // No more at once than it can run (maxInstances, utility/triggers.ts):
  // beyond that, the queue waits rather than having tasks turned away.
  rateLimits: { maxConcurrentDispatches: 10 },
  invoker: TASKS_INVOKER,
}, async (req) => {
  await Notifications.getOnResultsSettled(appConfig.db, app, isEmulator())(req.data);
});
// A linked set published together: one alert each (see links.ts).
export const sendLinkedPublishedAlerts = onTaskDispatched<Notifications.LinkPublishedTask>({
  // Retries wait out the rest of the set going live (up to its 9 minute sync).
  retryConfig: { maxAttempts: 12, minBackoffSeconds: 30, maxBackoffSeconds: 60 },
  rateLimits: { maxConcurrentDispatches: 10 },
  invoker: TASKS_INVOKER,
  secrets: [runtimeConfig],
}, async (req) => {
  await Notifications.getOnLinkPublishedSettled(appConfig.db, app, isEmulator(), undefined, alertEmail)(req.data);
});
export const followerIndexOnFavorite = database()
  .ref(`/${env}/users:favorites/{uid}/dancers/{aggregateId}`)
  .onWrite(Notifications.getOnFavoriteWritten(appConfig.db));
export const followerIndexOnCompetitionFavorite = database()
  .ref(`/${env}/users:favorites/{uid}/competitions/{competitionId}`)
  .onWrite(Notifications.getOnCompetitionFavoriteWritten(appConfig.db));
export const backfillFollowers = adminHttps.onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return Notifications.getOnBackfillFollowers(appConfig.db)();
});
// One competition's morning summary now (System admin › Tools, for trying it out).
export const sendMorningSummary = adminHttps.onCall(async (data, ctx) => {
  await ensureAdmin(ctx, appConfig.db);
  return Notifications.sendMorningSummaryNow(appConfig.db, app, isEmulator(), String(data?.competitionId ?? ''));
});
// Hourly: each competition's summary goes out in the run that lands between
// 06:00 and 06:59 where it's held (time zone from its coordinates).
export const morningSummaries = onSchedule({ schedule: '30 * * * *', timeZone: 'UTC', timeoutSeconds: 300 }, async () => {
  await Notifications.sendMorningSummaries(appConfig.db, app, isEmulator());
});

// On now (onNow.ts, ADR 0020): each answer about what's dancing on a platform
// is logged and the platform's pink line worked out again; daily, old answers go.
export const onNowVoted = appConfig.database.ref(`/${env}/competitions:onNow:votes/{competitionId}/{platformId}/{uid}`)
  .onWrite(OnNow.getOnVote(appConfig.db));
export const sweepOnNow = onSchedule({ schedule: '41 9 * * *', timeZone: 'UTC' }, async () => {
  await OnNow.sweepOnNow(appConfig.db);
});

// Profile view counts (profileViews.ts): hourly, any account that opened more
// than 50 different dancers' profiles today is flagged in System admin and
// emailed to the system admin. Clears what's older than 60 days at midnight.
export const flagProfileViews = onSchedule({ schedule: '15 * * * *', timeZone: 'UTC', timeoutSeconds: 300, secrets: [runtimeConfig] }, async () => {
  await checkProfileViews(appConfig, getAuth(app));
});

// Competition checks (healthChecks.ts, ADR 0023): hourly, so each goes out in
// the daytime where the competition is held.
export const competitionChecks = onSchedule({ schedule: '10 * * * *', timeZone: 'UTC', timeoutSeconds: 300, secrets: [runtimeConfig] }, async () => {
  await runHealthChecks(appConfig, getAuth(app), isEmulator());
});
