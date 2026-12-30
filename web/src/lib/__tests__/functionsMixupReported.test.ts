// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRtdb } from './fakeRtdb'

// "Not my Lauren" (functions/src/namesakes.ts, ADR 0021): the email to the
// system admin says who sent it, and a reply goes to them. Postmark is stubbed.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const postmark = vi.hoisted(() => ({ sent: [] as Json[] }))
vi.mock('../../../../functions/src/utility/email', () => ({
  getPostmark: () => ({ async sendEmailWithTemplate(message: Json) { postmark.sent.push(message) } }),
}))
const { getOnMixupReported } = await import('../../../../functions/src/namesakes')

const users: Json = {
  morag: { displayName: 'Morag Fraser', email: 'morag@example.test' },
  unnamed: { email: 'iain@example.test' },
}
const auth = {
  async getUser(uid: string) {
    if (!users[uid]) throw new Error('gone')
    return { ...users[uid], metadata: { creationTime: '2026-11-02T12:00:00Z' } }
  },
}
async function report(uid: string) {
  const rtdb = new FakeRtdb()
  rtdb.data = { dancers: { d1: { name: 'Isla Fraser' } } }
  const onReported = getOnMixupReported({ db: rtdb.ref() as never, email: 'admin@scotdance.app' }, auth)
  await onReported({ val: () => ({ c1: 1, c2: 2 }) }, { params: { dancerId: 'd1', uid } })
  return postmark.sent[0]
}

beforeEach(() => { postmark.sent.length = 0 })

describe('the shared name email', () => {
  it('says who sent it, and replies go to them', async () => {
    const email = await report('morag')
    expect(email).toMatchObject({ To: 'admin@scotdance.app', From: 'admin@scotdance.app', ReplyTo: 'morag@example.test' })
    expect(email.TemplateModel).toMatchObject({
      name: 'Isla Fraser',
      competitions: '2 competitions',
      sender: { name: 'Morag Fraser', email: 'morag@example.test' },
    })
  })

  it('goes by their address when the account has no name', async () => {
    const email = await report('unnamed')
    expect(email.ReplyTo).toBe('iain@example.test')
    expect(email.TemplateModel.sender).toMatchObject({ name: 'iain@example.test', email: null })
  })

  it('still goes out when the account has been deleted', async () => {
    const email = await report('gone')
    expect(email.ReplyTo).toBeUndefined()
    expect(email.TemplateModel.sender).toEqual({ name: null, email: null, replyTo: null })
  })
})
