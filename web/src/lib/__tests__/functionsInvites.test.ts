// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRtdb, snap, type TriggerEvent } from './fakeRtdb'

// Invites to help run a competition or an organisation (functions/src/invites.ts):
// each is emailed to the one address it's for, up to a day's worth per sender.
// One that isn't emailed says so (`emailFailed`), and stands. Accepting gives
// access, and deleting takes it away.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const sent = vi.hoisted(() => [] as Json[])
const postmark = vi.hoisted(() => ({ down: false }))
vi.mock('../../../../functions/src/utility/email', () => ({
  getPostmark: () => ({
    sendEmailWithTemplate: async (message: Json) => {
      if (postmark.down) throw new Error('Postmark is down')
      sent.push(message)
    },
  }),
}))
const { inviteTriggers, toCompetition, toOrganisation } = await import('../../../../functions/src/invites')
const { INVITES_PER_DAY, countInvite, oneAddress } = await import('../../../../functions/src/utility/recipients')

const KINDS = {
  competition: { to: toCompetition, id: 'c1', root: 'competitions' },
  organisation: { to: toOrganisation, id: 'o1', root: 'organisations' },
}
type Kind = keyof typeof KINDS

/** Times as the apps write them, each later than the last. */
const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`

function setup(kind: Kind = 'competition') {
  const { to, id, root } = KINDS[kind]
  const rtdb = new FakeRtdb()
  rtdb.write({
    'competitions/c1': { name: 'Cowal Games', date: '2027-08-27' },
    'organisations/o1/name': 'BCHDA',
    'users/organiser/displayName': 'Morag Test',
  })
  const pattern = `${root}:data/{${to.idParam}}/invites/{inviteId}`
  rtdb.patterns = [pattern]
  const on: Json = {}
  const ref = { onCreate: (h: Json) => (on.create = h), onUpdate: (h: Json) => (on.update = h), onDelete: (h: Json) => (on.delete = h) }
  const config = { db: rtdb.ref(), inviteLimits: rtdb.ref('limits'), name: 'ScotDance.app', email: 'admin@scotdance.app', url: 'https://scotdance.app' }
  inviteTriggers(to, pattern.replace('/{inviteId}', ''), { ref: () => ref }, config)

  const waiting: Array<{ event: TriggerEvent; uid?: string }> = []
  const collect = (uid?: string) => waiting.push(...rtdb.events.splice(0).map((event) => ({ event, uid })))
  const path = (inviteId = 'i1') => `${root}:data/${id}/invites/${inviteId}`

  /** An app's write to an invite (null deletes it). Nothing reacts until `settle`. */
  function write(uid: string, values: Json, inviteId?: string) {
    rtdb.write(values ? Object.fromEntries(Object.entries(values).map(([k, v]) => [`${path(inviteId)}/${k}`, v])) : { [path(inviteId)]: null })
    collect(uid)
  }
  /** The triggers for every write so far, oldest first, and for what they write. */
  async function settle() {
    while (waiting.length) {
      const { event, uid } = waiting.shift()!
      const eventRef = rtdb.ref(event.path)
      const was = { ...snap(event.before), ref: eventRef }
      const now = { ...snap(event.after), ref: eventRef }
      const ctx = { params: event.params, auth: uid ? { uid } : undefined }
      if (event.before === null) await on.create(now, ctx)
      else if (event.after === null) await on.delete(was, ctx)
      else await on.update({ before: was, after: now }, ctx)
      collect()
    }
  }
  return {
    rtdb,
    write,
    settle,
    send: (email: Json = 'isla@example.test', uid = 'organiser', inviteId?: string) => write(uid, { created: at(0), payload: { email }, origin: 'https://scotdance.app' }, inviteId),
    stored: (inviteId?: string) => rtdb.read(path(inviteId)) as Json,
    /** Whether they can manage it: both records, or neither. */
    access: (uid: string) => {
      const both = [rtdb.read(`users:permissions/${uid}/${root}/${id}`), rtdb.read(`${root}:permissions/${id}/users/${uid}`)]
      expect(both[0]).toBe(both[1])
      return both[0] === true
    },
  }
}

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  sent.length = 0
  postmark.down = false
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  logged.mockClear()
})

describe.each(Object.keys(KINDS) as Kind[])('an invite to a %s', (kind) => {
  it('is stamped with its sender, whatever the app said, and emailed to its one address', async () => {
    const { write, settle, stored } = setup(kind)
    write('organiser', { created: at(0), createdBy: 'someone-else', payload: { email: ' isla@example.test ' }, origin: 'https://scotdance.app' })
    await settle()
    expect(stored()).toEqual({ created: at(0), createdBy: 'organiser', payload: { email: ' isla@example.test ' }, origin: 'https://scotdance.app' })
    expect(sent).toHaveLength(1)
    const [{ To, TemplateAlias, TemplateModel }] = sent
    expect(To).toBe('isla@example.test')
    expect(TemplateAlias).toBe(`${kind}-invite`)
    expect(TemplateModel.inviter).toEqual({ name: 'Morag' })
    expect(TemplateModel[kind].name).toBe(kind === 'competition' ? 'Cowal Games' : 'BCHDA')
    expect(TemplateModel.invite.link).toBe(`https://scotdance.app/${kind === 'competition' ? 'competitions/c1' : 'organisations/o1'}/invites/i1`)
  })

  it('goes nowhere for a list of addresses', async () => {
    const { send, settle, stored } = setup(kind)
    send('a@example.test, b@example.test')
    await settle()
    expect(stored().emailFailed).toEqual(expect.any(String))
    expect(sent).toEqual([])
  })

  it('gives whoever accepts it access, until it’s deleted', async () => {
    const { send, write, settle, stored, access } = setup(kind)
    send()
    await settle()
    write('guest', { accepted: at(1) })
    await settle()
    expect(stored()).toMatchObject({ accepted: at(1), acceptedBy: 'guest' })
    expect(access('guest')).toBe(true)
    write('organiser', null)
    await settle()
    expect(access('guest')).toBe(false)
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('an invite', () => {
  it('from the old app gets its email, and its #/ link', async () => {
    const { write, settle } = setup()
    write('organiser', { created: at(0), payload: { email: 'isla@example.test' } })
    await settle()
    expect(sent[0].TemplateAlias).toBe('competition-admin-invite')
    expect(sent[0].TemplateModel.invite.link).toBe('https://scotdance.app/#/competitions/c1/invites/i1')
  })

  it.each([
    ['this app, which reopens it', { created: at(2), cancelled: null, accepted: null }],
    ['the old app, which leaves that to the server', { created: at(2) }],
  ])('is emailed and open again when a cancelled one is re-sent from %s', async (_, resend) => {
    const { send, write, settle, stored, access } = setup()
    send()
    write('organiser', { expires: at(1) })
    await settle()
    write('organiser', { cancelled: at(1) })
    await settle()
    write('another', resend)
    await settle()
    expect(sent).toHaveLength(2)
    expect(stored()).toMatchObject({ created: at(2), createdBy: 'another' })
    expect(stored()).not.toHaveProperty('cancelled')
    expect(stored()).not.toHaveProperty('expires')
    write('guest', { accepted: at(3) })
    await settle()
    expect(access('guest')).toBe(true)
  })

  it('says its email failed until one goes out', async () => {
    const { send, write, settle, stored } = setup()
    postmark.down = true
    send()
    await settle()
    expect(stored().emailFailed).toEqual(expect.any(String))
    postmark.down = false
    write('organiser', { created: at(1) })
    await settle()
    expect(stored()).not.toHaveProperty('emailFailed')
    expect(sent).toHaveLength(1)
  })

  it.each([
    ['cancelled', { cancelled: at(1) }],
    ['expired', { expires: at(1) }],
  ])('can’t be accepted once it’s %s', async (_, closed) => {
    const { send, write, settle, stored, access } = setup()
    send()
    await settle()
    write('organiser', closed)
    write('guest', { accepted: at(2) })
    await settle()
    expect(stored()).not.toHaveProperty('acceptedBy')
    expect(access('guest')).toBe(false)
  })

  it('stays accepted when it’s re-sent or cancelled after', async () => {
    const { send, write, settle, stored, access } = setup()
    send()
    write('guest', { accepted: at(1) })
    await settle()
    sent.length = 0
    write('organiser', { created: at(2) })
    write('organiser', { cancelled: at(3) })
    await settle()
    expect(sent).toEqual([])
    expect(stored()).toMatchObject({ accepted: at(1), acceptedBy: 'guest' })
    expect(access('guest')).toBe(true)
  })

  it('gives no one access when its accept is cleared', async () => {
    const { send, write, settle, stored, access } = setup()
    send()
    await settle()
    write('organiser', { cancelled: at(1) })
    write('guest', { accepted: at(2) })
    await settle()
    write('organiser', { accepted: null })
    await settle()
    expect(stored()).not.toHaveProperty('acceptedBy')
    expect(access('organiser')).toBe(false)
  })

  it('stops being emailed after a day’s worth, for that sender only', async () => {
    const { rtdb, send, settle, stored } = setup()
    rtdb.write({ 'limits/u1': { day: new Date().toISOString().slice(0, 10), sent: INVITES_PER_DAY - 1 } })
    send('a@example.test', 'u1', 'a')
    send('b@example.test', 'u1', 'b')
    send('c@example.test', 'u2', 'c')
    await settle()
    expect(['a', 'b', 'c'].map((id) => !!stored(id).emailFailed)).toEqual([false, true, false])
    expect(sent.map((m) => m.To)).toEqual(['a@example.test', 'c@example.test'])
  })
})

// The triggers run a moment after the write that set them off.
describe('an invite changed before the server gets to it', () => {
  it('stays cancelled, and isn’t emailed', async () => {
    const { send, write, settle, stored } = setup()
    send()
    write('organiser', { cancelled: at(1) })
    await settle()
    expect(stored().cancelled).toBe(at(1))
    expect(sent).toEqual([])
  })

  it('stays deleted, and isn’t emailed', async () => {
    const { send, write, settle, stored } = setup()
    send()
    write('organiser', null)
    await settle()
    expect(stored()).toBeNull()
    expect(sent).toEqual([])
  })

  it('stays deleted when its email fails after', async () => {
    const { rtdb, send, write, settle, stored } = setup()
    postmark.down = true
    send()
    rtdb.duringTransaction = (path) => {
      if (path.startsWith('limits')) write('organiser', null)
    }
    await settle()
    expect(logged).toHaveBeenCalledWith('invite email failed', expect.any(Error))
    expect(stored()).toBeNull()
  })

  it('stays accepted when it was being re-sent', async () => {
    const { send, write, settle, stored, access } = setup()
    send()
    await settle()
    write('organiser', { created: at(1) })
    write('guest', { accepted: at(2) })
    await settle()
    expect(stored()).toMatchObject({ accepted: at(2), acceptedBy: 'guest' })
    expect(access('guest')).toBe(true)
  })

  it('is emailed once when it’s sent twice', async () => {
    const { send, write, settle } = setup()
    send()
    write('organiser', { created: at(1) })
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('gives no access when it’s accepted, then deleted', async () => {
    const { send, write, settle, stored, access } = setup()
    send()
    await settle()
    write('guest', { accepted: at(1) })
    write('organiser', null)
    await settle()
    expect(stored()).toBeNull()
    expect(access('guest')).toBe(false)
  })

  it('leaves no access when it’s deleted while access is being given', async () => {
    const { rtdb, send, write, settle, access } = setup()
    send()
    await settle()
    write('guest', { accepted: at(1) })
    // Its delete, and the trigger for that, come before the access is saved.
    const update = rtdb.write.bind(rtdb)
    vi.spyOn(rtdb, 'write').mockImplementation((updates) => {
      if ('users:permissions/guest/competitions/c1' in updates && rtdb.read('competitions:data/c1/invites/i1')) {
        update({ 'competitions:data/c1/invites/i1': null })
        rtdb.events.length = 0
      }
      update(updates)
    })
    await settle()
    expect(access('guest')).toBe(false)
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
