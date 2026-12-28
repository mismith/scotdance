// `npm run e2e:mcp` (in web/): the assistants' paper jobs (e2e/backend-mcp-jobs.spec.ts) against emulators of their
// own, on ports 80 up from `npm run local`'s (firebase.evals.json), so it runs beside a dev stack and never touches
// its data or production. Starts empty, seeds what it needs, and stops when the tests end. Pass other spec names to
// run those instead (ones that open the app need `npm run local`).
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
// Not 60: that puts functions on 5061, a port fetch refuses
const OFFSET = 80

// Without an empty RUNTIME_CONFIG the emulator fetches the real one, and emails become real
const secrets = join(root, 'functions/.secret.local')
if (!existsSync(secrets) || !/^RUNTIME_CONFIG=/m.test(readFileSync(secrets, 'utf8'))) {
  console.error('functions/.secret.local needs RUNTIME_CONFIG={} (see docs/v4-release-runbook.md).')
  process.exit(1)
}

// The .nvmrc Node first, as `npm run local` does
const want = readFileSync(join(root, '.nvmrc'), 'utf8').trim()
const versions = join(homedir(), '.nvm/versions/node')
const node = existsSync(versions) && readdirSync(versions).filter((v) => v.startsWith(`v${want}.`)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop()
const PATH = node ? `${join(versions, node, 'bin')}:${process.env.PATH}` : process.env.PATH

// A short temp folder of its own: the emulators keep sockets there (macOS caps the path), and sharing one with
// another stack lets either delete the other's files on the way out
const TMPDIR = '/tmp/scotdance-evals'
mkdirSync(TMPDIR, { recursive: true })

const env = {
  ...process.env,
  PATH,
  TMPDIR,
  CI: '',
  E2E_EMULATOR_PORT_OFFSET: String(OFFSET),
  DATABASE_URL: 'https://scotdance.firebaseio.com',
  NODE_OPTIONS: `--require ${join(root, 'web/scripts/emulator-no-keepalive.cjs')}`,
}
execFileSync('npm', ['--prefix', 'functions', 'run', 'build'], { cwd: root, env, stdio: 'inherit' })

// No search here: a stand-in that says yes to everything, or the triggers that index what the tests seed retry
// against nothing and bury the results in errors
const search = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}'))
await new Promise((done) => search.listen(0, '127.0.0.1', done))
env.TYPESENSE_PORT = String(search.address().port)

const specs = process.argv.slice(2).join(' ') || 'backend-mcp-jobs'
const run = spawn(
  'npx',
  [
    'firebase', '--config', 'firebase.evals.json', 'emulators:exec',
    '--project', 'firebase-scotdance',
    // One functions worker, or seeding spawns so many that the database emulator falls over
    '--inspect-functions', String(9229 + OFFSET),
    // Storage too: removing a seeded competition deletes its files, which would otherwise ask the real bucket
    '--only', 'auth,database,functions,storage',
    `cd web && npx playwright test ${specs} --project=desktop`,
  ],
  { cwd: root, env, stdio: 'inherit' },
)
run.on('exit', (code) => process.exit(code ?? 1))
