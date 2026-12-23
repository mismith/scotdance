import { AsyncLocalStorage } from 'node:async_hooks';
import { V4_SITE } from '../utility/emailModel';

/** The version the MCP server reports to assistants */
export const SERVER_VERSION = '1.0.0';

/**
 * Where the server was until 2026-12-23. It still answers there, as that address, for assistants connected to it and
 * for the store apps up to 4.0.13, which give it out. It goes when next.scotdance.app does.
 */
const OLD_ORIGIN = 'https://next.scotdance.app';

const answering = new AsyncLocalStorage<string>();

/** Handle a request as the address it came to: an assistant refuses a server that names itself as another */
export const answerAs = (host: string | undefined, handle: () => void) => (
  host === new URL(OLD_ORIGIN).host ? answering.run(OLD_ORIGIN, handle) : handle()
);

/**
 * The public origin the server and its sign-in are served from (Hosting rewrites to the `mcp` function), with no
 * trailing slash. In the emulator it is the local web app.
 */
export const issuer = () => (
  process.env.MCP_ORIGIN
  || (process.env.FUNCTIONS_EMULATOR ? 'http://localhost:5273' : answering.getStore() ?? V4_SITE)
).replace(/\/+$/, '');

/** The app itself, for links to its pages: what a person opens, not where the server is */
export const site = () => (process.env.MCP_ORIGIN || process.env.FUNCTIONS_EMULATOR ? issuer() : V4_SITE);

/** The address assistants are given, and the one tokens are for (the OAuth `resource`) */
export const resource = () => `${issuer()}/mcp`;

/**
 * Running in the Functions emulator, never in production: the emulator sets both of these, and `emulated()` unlocks
 * `dev:` tokens and loopback client documents.
 */
export const emulated = () => process.env.FUNCTIONS_EMULATOR === 'true' && Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

/** The web app's API key. It is public (it ships in the app), and Identity Toolkit needs it to sign in with a custom token. */
const WEB_API_KEY = 'AIzaSyCxvA2RMvlCQ3WCzAqPotD8IOhnmCtQ1xM';

/** Where the assistant's session talks to Identity Toolkit and the Realtime Database (mcp/session.ts) */
export function endpoints(): { signIn: string; database: string; } {
  const authHost = emulated() ? process.env.FIREBASE_AUTH_EMULATOR_HOST : undefined;
  const dbHost = emulated() ? process.env.FIREBASE_DATABASE_EMULATOR_HOST : undefined;
  const key = process.env.WEB_API_KEY || (authHost ? 'demo' : WEB_API_KEY);
  return {
    signIn: `${authHost ? `http://${authHost}/` : 'https://'}identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${key}`,
    database: dbHost ? `http://${dbHost}` : 'https://scotdance.firebaseio.com',
  };
}
