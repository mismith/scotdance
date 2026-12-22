// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRtdb, snap } from './fakeRtdb'

// Invites to help run a competition or an organisation (functions/src/invites.ts,
// organisations.ts): each is emailed to the one address it's for, up to a day's
// worth per sender. One that isn't emailed says so (`emailFailed`), and stands.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const sent = vi.hoisted(() => [] as Json[])
vi.mock('../../../../functions/src/utility/email', () => ({
  getPostmark: () => ({ sendEmailWithTemplate: async (message: Json) => void sent.push(message) }),
}))
const { default: Invites } = await import('../../../../functions/src/invites')
const { OrganisationInvites } = await import('../../../../functions/src/organisations')
const { INVITES_PER_DAY, countInvite, oneAddress } = await import('../../../../functions/src/utility/recipients')

function setup() {
  const rtdb = new FakeRtdb()
  rtdb.write({ 'competitions/c1': { name: 'Cowal Games', date: '2027-08-27' }, 'organisations/o1/name': 'BCHDA' })
  const config = { db: rtdb.ref(), inviteLimits: rtdb.ref('limits'), name: 'ScotDance.app', email: 'admin@scotdance.app', url: 'https://scotdance.app' }
  let n = 0
  async function invite(email: Json, { uid = 'u1', to = 'competition' } = {}) {
    const inviteId = `i${n++}`
    const path = `invites/${inviteId}`
    rtdb.write({ [path]: { created: '2026-12-21T10:00:00.000Z', createdBy: uid, payload: { email } } })
    const ref = rtdb.ref(path)
    const params = { competitionId: 'c1', organisationId: 'o1', inviteId }
    const Kind = (to === 'competition' ? Invites : OrganisationInvites) as Json
    await new Kind({}, config).handleCreate({ ...snap(rtdb.read(path)), ref }, { params, auth: { uid } })
    return rtdb.read(path) as Json
  }
  return { rtdb, invite }
}

beforeEach(() => {
  sent.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('an invite', () => {
  it.each(['competition', 'organisation'])('to a %s is emailed to its one address', async (to) => {
    const { invite } = setup()
    expect((await invite(' isla@example.test ', { to })).emailFailed).toBeUndefined()
    expect(sent.map((m) => m.To)).toEqual(['isla@example.test'])
  })

  it.each(['competition', 'organisation'])('to a %s goes nowhere for a list of addresses', async (to) => {
    const { invite } = setup()
    expect((await invite('a@example.test, b@example.test', { to })).emailFailed).toEqual(expect.any(String))
    expect(sent).toEqual([])
  })

  it('stops being emailed after a day’s worth, across competitions and organisations, for that sender only', async () => {
    const { rtdb, invite } = setup()
    rtdb.write({ 'limits/u1': { day: new Date().toISOString().slice(0, 10), sent: INVITES_PER_DAY - 1 } })
    expect((await invite('a@example.test')).emailFailed).toBeUndefined()
    expect((await invite('b@example.test', { to: 'organisation' })).emailFailed).toEqual(expect.any(String))
    expect((await invite('c@example.test')).emailFailed).toEqual(expect.any(String))
    expect((await invite('d@example.test', { uid: 'u2' })).emailFailed).toBeUndefined()
    expect(sent.map((m) => m.To)).toEqual(['a@example.test', 'd@example.test'])
  })
})

it('counts sends made at the same moment, and starts again the next day', async () => {
  const limits = new FakeRtdb().ref('limits') as Json
  const now = Date.parse('2026-12-21T23:59:00Z')
  const all = await Promise.all(Array.from({ length: INVITES_PER_DAY + 10 }, () => countInvite(limits, 'u1', now)))
  expect(all.filter(Boolean)).toHaveLength(INVITES_PER_DAY)
  expect(await countInvite(limits, 'u1', now + 120_000)).toBe(true)
})

it('takes one plain address, and nothing else', () => {
  for (const ok of ['a@b.co', "morag.o'neil+dance@mail.example.co.uk", 'isla@bücher.example']) expect(oneAddress(ok), ok).toBe(ok)
  for (const bad of ['a@b.co,c@d.co', 'a@b.co;c@d.co', 'a@b.co c@d.co', 'a@b.co\nc@d.co', 'Isla <a@b.co>', 'a@b', '@b.co', 'a@@b.co', '', null, undefined, 42, ['a@b.co'], `${'a'.repeat(250)}@b.co`])
    expect(oneAddress(bad), String(bad)).toBeNull()
})
