import { serviceProof } from './toolPass';

/** Tools told, durably, when a ScotDance.app account is deleted (queue: `<tool>:accountDeletions/{uid}`). */
export const DELETION_TOOLS = ['entries', 'binder', 'challenge', 'connect'] as const;
export type DeletionTool = (typeof DELETION_TOOLS)[number];

/** Service-identity audiences are the receivers' production URLs, also when the call goes to an emulator. */
export const DELETION_URLS: Record<DeletionTool, string> = {
  entries: 'https://us-central1-scotdance-entries.cloudfunctions.net/deleteScotDanceAccount',
  binder: 'https://us-central1-scotdance-binder.cloudfunctions.net/deleteScotDanceAccount',
  challenge: 'https://us-central1-scotdance-challenge.cloudfunctions.net/deleteScotDanceAccount',
  connect: 'https://us-central1-scotdance-connect.cloudfunctions.net/api',
};

export type Send = (url: string, body: unknown) => Promise<{ ok: boolean; status: number }>;
export const post: Send = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });

/** Connect is a plain API, not a callable: it takes the proof as a header, and only the account's id. */
const postToConnect: Send = (url, body) => {
  const { uid, service } = (body as { data: { uid: string; service: string } }).data;
  return fetch(`${url}/identity/deleted`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${service}` },
    body: JSON.stringify({ uid }),
    signal: AbortSignal.timeout(30_000),
  });
};
const sender = (tool: DeletionTool) => tool === 'connect' ? postToConnect : post;

/**
 * Queue a deleted account for every tool, each on its own so one's failure never blocks the others.
 * Google may deliver the event more than once: a request that's already there, even a completed one, stays as it is.
 */
export async function queueAccountDeletion(db: any, uid: string) {
  await Promise.all(DELETION_TOOLS.map((tool) => db.child(`${tool}:accountDeletions/${uid}`)
    .transaction((previous: unknown) => previous ?? { deletedAt: Date.now(), state: 'pending' })));
}

/**
 * Account deletion is distinct from unlinking a tool: persist the request before delivery.
 * A missing service proof fails the delivery so it is retried.
 */
export async function sendAccountDeletion(
  tool: DeletionTool, db: any, url: string, uid: string, send: Send = sender(tool), proof = serviceProof,
) {
  const path = `${tool}:accountDeletions/${uid}`;
  const request = (await db.child(path).get()).val();
  if (!request || request.state === 'complete') return;
  const service = await proof(DELETION_URLS[tool]);
  const result = await send(url, { data: { uid, deletedAt: request.deletedAt, service } });
  if (!result.ok) throw new Error(`${tool} account deletion answered ${result.status}`);
  await db.child(path).update({ state: 'complete', completedAt: Date.now() });
}

export async function retryAccountDeletions(
  tool: DeletionTool, db: any, url: string, send: Send = sender(tool), proof = serviceProof,
) {
  const requests = (await db.child(`${tool}:accountDeletions`).orderByChild('state').equalTo('pending').limitToFirst(100).get()).val() ?? {};
  const deadline = Date.now() + 45_000;
  for (const uid of Object.keys(requests)) {
    if (Date.now() >= deadline) break;
    await sendAccountDeletion(tool, db, url, uid, send, proof)
      .catch((error) => console.error(`${tool} account deletion retry failed`, uid, error));
  }
}
