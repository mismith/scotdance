// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FirebaseInvites } from '../../../../functions/src/utility/firebaseInvites'
import { FakeRtdb } from './fakeRtdb'

// What an invite's changes set off (functions/src/utility/firebaseInvites.ts).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any
const past = '2026-12-01T10:00:00.000Z'
const later = '2026-12-02T10:00:00.000Z'
const ctx = { params: { inviteId: 'i1' }, auth: { uid: 'u2' } }

const snap = (value: Json) => ({
  val: () => value,
  child: (key: string) => ({ val: () => value?.[key] ?? null }),
})

const done: string[] = []
class Invites extends FirebaseInvites {
  async handleCreate() {
    done.push('emailed')
  }
  async handleAccept(s: Json) {
    done.push(`accepted by ${s.val().acceptedBy}`)
  }
  async handleCancel() {
    done.push('cancelled')
  }
  async handleError(err: Error) {
    done.push(err.message)
  }
}

/** Runs the trigger for an invite going from one state to another, and gives back what's stored. */
async function change(before: Json, after: Json) {
  const rtdb = new FakeRtdb()
  rtdb.write({ 'invites/i1': after })
  const on: Json = {}
  const ref = {
    onCreate: (h: Json) => (on.create = h),
    onUpdate: (h: Json) => (on.update = h),
    onDelete: (h: Json) => (on.delete = h),
  }
  new Invites({ ref: () => ref }, {}).hook('invites')
  const now = { ...snap(after), ref: rtdb.ref('invites/i1') }
  await (before
    ? on.update({ before: snap(before), after: now }, ctx)
    : on.create(now, ctx))
  return rtdb.read('invites/i1') as Json
}

beforeEach(() => {
  done.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('an invite', () => {
  it('is stamped with its sender and emailed when it’s made', async () => {
    expect(await change(null, { created: past, createdBy: 'someone-else' })).toEqual({
      created: past,
      createdBy: 'u2',
    })
    expect(done).toEqual(['emailed'])
  })

  it('is emailed again when it’s re-sent, forgetting that it was cancelled', async () => {
    expect(
      await change(
        { created: past, cancelled: past },
        { created: later, cancelled: past },
      ),
    ).toEqual({ created: later, createdBy: 'u2' })
    expect(done).toEqual(['emailed'])
  })

  it('records who accepted it', async () => {
    expect(
      (await change({ created: past }, { created: past, accepted: later })).acceptedBy,
    ).toBe('u2')
    expect(done).toEqual(['accepted by u2'])
  })

  it.each([
    [
      'accepting one that was cancelled',
      { cancelled: past },
      { cancelled: past, accepted: later },
      'invite was cancelled',
    ],
    [
      'accepting one that has expired',
      { expires: past },
      { expires: past, accepted: later },
      'invite has expired',
    ],
    [
      're-sending one already accepted',
      { created: past, accepted: past },
      { created: later, accepted: past },
      'invite already accepted',
    ],
    [
      'cancelling one already accepted',
      { accepted: past },
      { accepted: past, cancelled: later },
      'invite already accepted',
    ],
  ])('refuses %s', async (_, before, after, message) => {
    expect((await change(before, after)).acceptedBy).toBeUndefined()
    expect(done).toEqual([message])
  })

  it('does nothing when something else about it changes', async () => {
    await change({ created: past }, { created: past, emailFailed: later })
    expect(done).toEqual([])
  })
})
