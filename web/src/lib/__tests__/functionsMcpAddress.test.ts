// @vitest-environment node
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll as after, beforeAll as before, describe, test } from 'vitest'
import { mcpApp } from '../../../../functions/src/mcp/app'
import type { Deps } from '../../../../functions/src/mcp/session'
import { decide } from '../../../../functions/src/oauth/connect'
import { harness, pkce, type Harness } from './oauthHarness'

// The server moved from next.scotdance.app to scotdance.app, and still answers at the old address as the old address.
// Here it runs with its real addresses, not the emulator's.

const NEW = 'https://scotdance.app'
const OLD = 'https://next.scotdance.app'
const REDIRECT = 'https://claude.example/callback'

let h: Harness
let clientId: string
let server: Server
let base: string
const env = { ...process.env }

before(async () => {
  h = await harness()
  clientId = h.client()
  delete process.env.MCP_ORIGIN
  server = createServer(mcpApp({} as Deps))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(async () => {
  process.env = env
  await new Promise((done) => server.close(done))
  await h.close()
})

/** The addresses the live server uses; client documents on loopback are only allowed in the emulator */
const live = async <T>(run: () => Promise<T>) => {
  delete process.env.FUNCTIONS_EMULATOR
  try {
    return await run()
  } finally {
    process.env.FUNCTIONS_EMULATOR = 'true'
  }
}
const get = (path: string, host: string) => fetch(`${base}${path}`, { headers: { 'X-Forwarded-Host': host }, redirect: 'manual' })
const json = async (res: Response) => (await res.json()) as Record<string, unknown>

describe('which address the server answers as', () => {
  test.each([
    ['scotdance.app', NEW],
    ['next.scotdance.app', OLD],
    ['evil.example', NEW],
  ])('asked at %s', async (host, origin) => {
    await live(async () => {
      const resource = await json(await get('/.well-known/oauth-protected-resource/mcp', host))
      assert.equal(resource.resource, `${origin}/mcp`)
      assert.deepEqual(resource.authorization_servers, [origin])
      assert.equal(resource.resource_documentation, `${NEW}/ai`)
      const auth = await json(await get('/.well-known/oauth-authorization-server', host))
      assert.equal(auth.issuer, origin)
      assert.equal(auth.token_endpoint, `${origin}/oauth/token`)
      const refused = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-Host': host },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      })
      assert.equal(refused.status, 401)
      assert.equal(refused.headers.get('www-authenticate'), `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)
    })
  })

  test('approving goes back as the address that was asked', async () => {
    for (const origin of [OLD, NEW]) {
      h.store.docs.set('oauth:requests/r1', {
        id: 'r1', client: { id: clientId, name: 'Claude' }, redirectUri: REDIRECT, codeChallenge: pkce().challenge,
        scope: 'manage', state: 'st8', resource: `${origin}/mcp`, expiresAt: h.clock.now + 60_000,
      })
      const { redirect } = await decide('u1', { request: 'r1' })
      assert.equal(new URL(redirect).searchParams.get('iss'), origin)
    }
  })
})
