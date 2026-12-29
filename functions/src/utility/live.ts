// Data an instance keeps in memory, in step with the database. The first
// read downloads it; after that the database sends only what changed, so
// searching costs next to nothing.

const CHECK_MS = 60 * 1000;
// Never written, and not in anything kept live: the SDK would answer that from memory.
const CHECK_PATH = 'search:check';
const ANSWER_MS = 1500;
const FIRST_MS = 10 * 1000;

function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took too long`)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** What's at `ref`, as `make` turns it out: made again only after a change. */
function live<T>(ref: any, make: (value: any) => T): () => Promise<T> {
  let first: Promise<void> | null = null;
  let snapshot: any;
  let made: { value: T } | null = null;
  return async () => {
    first ??= new Promise<void>((resolve, reject) => {
      ref.on('value', (snap: any) => {
        snapshot = snap;
        made = null;
        resolve();
      }, (error: Error) => {
        // The database has stopped sending: the next search asks again.
        first = null;
        reject(error);
      });
    });
    await within(FIRST_MS, 'Reading the search data', first);
    made ??= { value: make(snapshot.val()) };
    return made.value;
  };
}

/**
 * Live data under `db`, checked to be up to date. An instance is frozen
 * between requests, and its connection can die without it noticing, so once a
 * minute it asks the database something small: an answer comes after every
 * change sent before it. No answer means a new connection, which catches up.
 */
export function liveData(db: any) {
  let checked = 0;
  let checking: Promise<void> | null = null;
  const ping = (ms: number) => within(ms, 'The database', db.child(CHECK_PATH).get());

  async function check() {
    try {
      await ping(checked ? ANSWER_MS : FIRST_MS);
    } catch {
      db.database?.goOffline();
      db.database?.goOnline();
      await ping(FIRST_MS);
    }
    checked = Date.now();
  }

  return {
    at: <T>(path: string, make: (value: any) => T) => live(db.child(path), make),
    async upToDate() {
      if (Date.now() - checked < CHECK_MS) return;
      checking ??= check().finally(() => { checking = null; });
      await checking;
    },
  };
}
