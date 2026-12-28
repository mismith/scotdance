// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRtdb, snap } from './fakeRtdb'

// Submissions (functions/src/submissions.ts). Arriving, one is approved at
// once when there's nothing to look at, or waits saying why. Rejecting one
// with a reply emails it once, in competition-submission-rejected, and the
// submission says how it went. Nothing goes out without a reply, for spam, or
// once the rejection is moot. Each email follows the app it came from: no
// origin is the v3 app's template and links, an origin the v4 one's; emails
// to admin@ are always v4. Postmark is stubbed: each email that would go out
// lands in `postmark.sent`.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const postmark = vi.hoisted(() => ({ sent: [] as Json[], fail: false, during: null as (() => void) | null }))
vi.mock('../../../../functions/src/utility/email', () => ({
  getPostmark: () => ({
    async sendEmailWithTemplate(message: Json) {
      postmark.during?.()
      if (postmark.fail) throw new Error('Inactive recipient')
      postmark.sent.push(message)
      return { MessageID: 'stub' }
    },
  }),
}))
const { default: Submissions, replyModel, summary } = await import('../../../../functions/src/submissions')

const PATH = 'competitions:submissions'
const SUBMISSION = {
  competition: { name: 'Cowal Games Highland Dancing', date: '2027-08-27', venue: ' Dunoon Stadium', location: 'Dunoon ' },
  contact: { name: 'Morag Fraser', email: 'morag@example.test' },
  submitted: '2026-10-04T09:00:00.000Z',
}
const REPLY = 'Is this the dancing at the Cowal Gathering?\nIt’s listed already.\n\n\nIf so, I can add you as one of its admins.'
const rejectedWith = (rejection: Json, at = '2026-10-06T10:00:00.000Z') => ({
  rejected: at,
  rejectedBy: 'admin-1',
  rejection,
  replied: null,
  replyFailed: null,
})

function setup() {
  const rtdb = new FakeRtdb()
  rtdb.write({ 'users/admin-1/displayName': 'Murray Rowan', [`${PATH}/s1`]: SUBMISSION })
  // The trigger builders hand back the handlers, to call as the platform would.
  const database = { ref: () => ({ onCreate: (h: Json) => h, onUpdate: (h: Json) => h }) }
  const submissions = new Submissions(database, { db: rtdb.ref(), name: 'ScotDance.app', description: 'Highland dancing event tracker', email: 'admin@scotdance.app', url: 'https://scotdance.app' })
  const { onUpdate } = submissions.hook(PATH)

  const snapshot = (value: Json) => ({
    ...snap(value),
    ref: rtdb.ref(`${PATH}/s1`),
    key: 's1',
    child: (path: string) => snap(path.split('/').reduce((v, k) => v?.[k] ?? null, value)),
  })
  /** Change the submission as the app does; returns the trigger event, to deliver now or later. */
  function change(updates: Record<string, Json>) {
    const before = rtdb.read(`${PATH}/s1`)
    rtdb.write(Object.fromEntries(Object.entries(updates).map(([k, v]) => [`${PATH}/s1/${k}`, v])))
    const after = rtdb.read(`${PATH}/s1`)
    return (uid = 'admin-1') => onUpdate({ before: snapshot(before), after: snapshot(after) }, { params: { submissionId: 's1' }, auth: { uid } })
  }
  return { rtdb, change, read: () => rtdb.read(`${PATH}/s1`) }
}

beforeEach(() => {
  postmark.sent.length = 0
  postmark.fail = false
  postmark.during = null
})

describe('a rejection with a reply', () => {
  it('is emailed once, in the note around it, signed with their first name', async () => {
    const { change, read } = setup()
    await change(rejectedWith({ reason: 'duplicate', reply: REPLY }))()
    expect(postmark.sent).toHaveLength(1)
    const [email] = postmark.sent
    expect(email).toMatchObject({ From: 'admin@scotdance.app', To: 'morag@example.test', TemplateAlias: 'competition-submission-rejected' })
    expect(email.TemplateModel).toMatchObject({
      signer: 'Murray',
      competition: { name: 'Cowal Games Highland Dancing' },
      contact: { name: 'Morag Fraser' },
      summary: { date: 'Friday 27 August 2027', where: 'Dunoon Stadium, Dunoon' },
      reply: {
        paragraphs: [{ lines: ['Is this the dancing at the Cowal Gathering?', 'It’s listed already.'] }, { lines: ['If so, I can add you as one of its admins.'] }],
        text: 'Is this the dancing at the Cowal Gathering?\nIt’s listed already.\n\nIf so, I can add you as one of its admins.',
      },
    })
    expect(read().replied).toEqual(expect.any(String))
    expect(read().replyFailed).toBeUndefined()
  })

  it('greets them by the name they gave, or just Hello', async () => {
    const { rtdb, change } = setup()
    rtdb.write({ [`${PATH}/s1/contact/name`]: '  Morag  ' })
    await change(rejectedWith({ reply: 'Hi' }))()
    rtdb.write({ [`${PATH}/s1/contact/name`]: ' ' })
    await change({ rejected: '2026-10-06T11:00:00.000Z' })()
    expect(postmark.sent.map((e) => e.TemplateModel.contact.name)).toEqual(['Morag', null])
  })

  it('is signed by whoever sends it, or not by name when they have none', async () => {
    const { rtdb, change } = setup()
    rtdb.write({ 'users/admin-2/displayName': 'Isla Ross' })
    await change(rejectedWith({ reply: 'Hi' }))('admin-2')
    await change({ rejected: '2026-10-06T11:00:00.000Z' })('admin-3')
    expect(postmark.sent.map((e) => e.TemplateModel.signer)).toEqual(['Isla', null])
  })
})

describe('no email', () => {
  it('without a reply, for spam, for an edit or for Undo', async () => {
    const { change, read } = setup()
    await change(rejectedWith({ reason: 'invalid' }))()
    await change({ 'competition/name': 'Cowal Games' })()
    await change({ rejected: null, rejectedBy: null, rejection: null })()
    await change(rejectedWith({ reason: 'spam', reply: 'Hello' }, '2026-10-06T12:00:00.000Z'))()
    await change(rejectedWith({ reply: '  \n ' }, '2026-10-06T13:00:00.000Z'))()
    expect(postmark.sent).toHaveLength(0)
    expect(read().replied).toBeUndefined()
    expect(read().replyFailed).toBeUndefined()
  })

  it('once it’s moot: approved, rejected again or deleted before the event arrives', async () => {
    // (Approved as the old admin does it, which doesn't know to clear `rejected`.)
    const approved = setup()
    const rejected = approved.change(rejectedWith({ reply: 'Hi' }))
    await approved.change({ approved: '2026-10-06T10:01:00.000Z' })()
    await rejected()
    expect(postmark.sent).toHaveLength(0)

    const again = setup()
    const first = again.change(rejectedWith({ reply: 'First' }))
    await again.change({ rejected: null, rejectedBy: null, rejection: null })()
    const second = again.change(rejectedWith({ reply: 'Second' }, '2026-10-06T10:03:00.000Z'))
    await first()
    expect(postmark.sent).toHaveLength(0)
    await second()
    expect(postmark.sent.map((e) => e.TemplateModel.reply.text)).toEqual(['Second'])

    const deleted = setup()
    const third = deleted.change(rejectedWith({ reply: 'Third' }))
    deleted.rtdb.write({ [`${PATH}/s1`]: null })
    await third()
    expect(postmark.sent).toHaveLength(1)
    expect(deleted.read()).toBeNull()
  })
})

describe('a reply that didn’t go out', () => {
  it('says so, and Send again tries once more (once, however often it’s tapped)', async () => {
    const { change, read } = setup()
    postmark.fail = true
    await change(rejectedWith({ reply: 'Hi' }))()
    expect(read().replyFailed).toEqual(expect.any(String))
    expect(read().replied).toBeUndefined()

    postmark.fail = false
    const tap = change({ 'rejection/retried': '2026-10-06T10:05:00.000Z', replyFailed: null })
    const tapAgain = change({ 'rejection/retried': '2026-10-06T10:05:01.000Z', replyFailed: null })
    await tap()
    await tapAgain()
    expect(postmark.sent).toHaveLength(1)
    expect(read().replied).toEqual(expect.any(String))
    expect(read().replyFailed).toBeUndefined()
    // Still rejected when it was.
    expect(read().rejected).toBe('2026-10-06T10:00:00.000Z')
  })

  it('isn’t brought back by its result if it’s deleted while sending', async () => {
    for (const fail of [true, false]) {
      const { change, rtdb, read } = setup()
      postmark.fail = fail
      postmark.during = () => rtdb.write({ [`${PATH}/s1`]: null })
      await change(rejectedWith({ reply: 'Hi' }))()
      expect(read()).toBeNull()
    }
  })
})

// Arriving, as the platform runs it: each write's trigger events in turn
// (the ones the handlers' own writes cause too), until there are none.
function arrival(findPlace?: (words: string) => Promise<Json>) {
  const rtdb = new FakeRtdb()
  rtdb.patterns = [`${PATH}/{submissionId}`]
  rtdb.write({ 'users/admin-1/displayName': 'Murray Rowan' })
  const database = { ref: () => ({ onCreate: (h: Json) => h, onUpdate: (h: Json) => h }) }
  const submissions = new Submissions(database, { db: rtdb.ref(), name: 'ScotDance.app', description: 'Highland dancing event tracker', email: 'admin@scotdance.app', url: 'https://scotdance.app', ...(findPlace && { findPlace: () => findPlace }) })
  const { onCreate, onUpdate } = submissions.hook(PATH)
  const snapshot = (path: string, value: Json) => ({
    ...snap(value),
    ref: rtdb.ref(path),
    key: path.split('/').at(-1),
    child: (p: string) => snap(p.split('/').reduce((v, k) => v?.[k] ?? null, value)),
  })
  /** Deliver what's queued; `uid` is whoever made the writes (none for the server's). */
  async function settle(uid?: string) {
    while (rtdb.events.length) {
      const { path, params, before, after } = rtdb.events.shift()!
      const ctx = { params, ...(uid && { auth: { uid } }) }
      if (before === null && after !== null) await onCreate(snapshot(path, after), ctx)
      else if (before !== null && after !== null) await onUpdate({ before: snapshot(path, before), after: snapshot(path, after) }, ctx)
    }
  }
  /** A submission, from Submit, by an organiser. */
  async function submit(competition: Json = {}, extra: Json = {}) {
    rtdb.write({ [`${PATH}/s1`]: { ...SUBMISSION, competition: { ...SUBMISSION.competition, ...competition }, ...extra } })
    await settle('organiser-1')
  }
  /** A change in Submissions, by Murray. */
  async function change(updates: Record<string, Json>) {
    rtdb.write(updates)
    await settle('admin-1')
  }
  const competitions = () => Object.entries(rtdb.read('competitions') ?? {})
  /** Deliver what's queued all at once, as two instances would (then what that queues, likewise). */
  async function settleTogether(uid?: string) {
    while (rtdb.events.length) {
      const events = rtdb.events.splice(0)
      await Promise.all(events.map(({ path, params, before, after }) => {
        const ctx = { params, ...(uid && { auth: { uid } }) }
        if (before === null && after !== null) return onCreate(snapshot(path, after), ctx)
        if (before !== null && after !== null) return onUpdate({ before: snapshot(path, before), after: snapshot(path, after) }, ctx)
        return null
      }))
    }
  }
  return { rtdb, submissions, submit, change, settle, settleTogether, competitions, read: (id = 's1') => rtdb.read(`${PATH}/${id}`) }
}
const sentTemplates = () => postmark.sent.map((e) => e.TemplateAlias)

describe('a new submission', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-06T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('keeps its registration number as sent: the app showed it tidied, so nothing here changes it', async () => {
    const { submit, read } = arrival()
    await submit({ sobhd: ' C-MB-22-143 ' })
    expect(read().competition.sobhd).toBe(' C-MB-22-143 ')
    expect(read().submittedBy).toBe('organiser-1')
  })

  it('a venue typed, not picked, is put on the map as it arrives, and the competition is made with the pin', async () => {
    const asked: string[] = []
    const { submit, read, competitions } = arrival(async (words) => {
      asked.push(words)
      return { lat: 55.95, lng: -4.92, country: 'GB', region: 'Scotland', locality: 'Dunoon', formatted: 'Dunoon Stadium, Dunoon' }
    })
    await submit({ country: 'GB' })
    expect(asked).toEqual(['Dunoon Stadium, Dunoon, United Kingdom'])
    // What was typed is as typed
    expect(read().competition).toMatchObject({ venue: ' Dunoon Stadium', location: 'Dunoon ', lat: 55.95, lng: -4.92, region: 'Scotland', locality: 'Dunoon' })
    expect(competitions()[0][1]).toMatchObject({ lat: 55.95, lng: -4.92, country: 'GB' })
  })

  it('one picked from the search keeps its pin; nothing found, or found abroad, leaves it off the map', async () => {
    const picked = arrival(async () => { throw new Error('looked up a picked venue') })
    await picked.submit({ lat: 1, lng: 2 })
    expect(picked.read().competition).toMatchObject({ lat: 1, lng: 2 })
    for (const hit of [null, { lat: 45, lng: -110, country: 'US', region: 'MT', locality: 'Dunoon', formatted: 'Elsewhere' }]) {
      const lost = arrival(async () => hit)
      await lost.submit({ country: 'GB' })
      expect(lost.read().competition.lat).toBeUndefined()
      expect(lost.read().approved).toBeTruthy()
    }
  })

  it('with nothing to look at, is approved at once: they hear it’s approved, and Murray that it was', async () => {
    const { submit, read, competitions } = arrival()
    await submit()
    expect(read()).toMatchObject({ approved: expect.any(String), autoApproved: true, approvedBy: 'auto' })
    expect(read().review).toBeUndefined()
    const [[competitionId, competition]] = competitions()
    expect(read().competitionId).toBe(competitionId)
    expect(competition).toMatchObject({ name: 'Cowal Games Highland Dancing', submissionId: 's1' })
    expect(sentTemplates()).toEqual(['competition-submission-approved', 'admin-submission-auto-approved'])
    expect(postmark.sent[0].TemplateModel.admin.link).toBe(`https://scotdance.app/#/competitions/${competitionId}/admin`)
    const murrays = postmark.sent[1]
    expect(murrays).toMatchObject({ To: 'admin@scotdance.app', ReplyTo: 'morag@example.test' })
    expect(murrays.TemplateModel).toMatchObject({
      competition: { name: 'Cowal Games Highland Dancing' },
      summary: { date: 'Friday 27 August 2027', where: 'Dunoon Stadium, Dunoon', tile: { month: 'Aug', day: '27', year: '2027' } },
      app: { url: 'https://scotdance.app', preview: null },
      admin: { link: `https://scotdance.app/competitions/${competitionId}/manage` },
    })
  })

  it('with something to look at, waits saying why, and both hear it’s waiting', async () => {
    const { submit, read, competitions } = arrival()
    await submit({ name: 'COWAL GAMES HIGHLAND DANCING', location: '' })
    expect(read().approved).toBeUndefined()
    expect(read().review).toEqual(['The name is in capitals', 'There’s no town or city'])
    expect(competitions()).toEqual([])
    expect(sentTemplates()).toEqual(['competition-submission', 'admin-submission-review'])
    expect(postmark.sent[1].TemplateModel).toMatchObject({
      review: { reasons: ['The name is in capitals', 'There’s no town or city'] },
      admin: { link: 'https://scotdance.app/admin/submissions/s1' },
    })
  })

  it('with no name, date or town (one the rules let through before), waits saying why, and no one is emailed', async () => {
    const { rtdb, settle, read, competitions } = arrival()
    rtdb.write({ [`${PATH}/s1`]: { contact: SUBMISSION.contact, submitted: SUBMISSION.submitted } })
    await settle('organiser-1')
    expect(read().review).toEqual(['There’s no name', 'There’s no date', 'There’s no town or city'])
    expect(read().approved).toBeUndefined()
    expect(competitions()).toEqual([])
    expect(postmark.sent).toHaveLength(0)
  })

  it('decided while it’s checked (or deleted) is left be', async () => {
    const decided = arrival()
    let tries = 0
    // The second transaction is the check's: Murray rejects it just then.
    decided.rtdb.duringTransaction = () => {
      tries += 1
      if (tries === 2) decided.rtdb.write({ [`${PATH}/s1/rejected`]: '2026-10-06T12:00:01.000Z' })
    }
    await decided.submit()
    expect(decided.read().approved).toBeUndefined()
    expect(decided.competitions()).toEqual([])
    expect(postmark.sent).toEqual([])

    const deleted = arrival()
    let calls = 0
    deleted.rtdb.duringTransaction = () => {
      calls += 1
      if (calls === 2) deleted.rtdb.write({ [`${PATH}/s1`]: null })
    }
    await deleted.submit({ location: '' })
    expect(deleted.read()).toBeNull()
    expect(postmark.sent).toEqual([])
  })

  it('tidied while it waits says what’s left, and still waits for Murray', async () => {
    const { submit, change, read } = arrival()
    await submit({ name: 'COWAL GAMES HIGHLAND DANCING', location: '' })
    await change({ [`${PATH}/s1/competition/name`]: 'Cowal Games Highland Dancing' })
    expect(read().review).toEqual(['There’s no town or city'])
    await change({ [`${PATH}/s1/competition/location`]: 'Dunoon' })
    expect(read().review).toBeUndefined()
    expect(read().approved).toBeUndefined()
    // (No more emails than the two as it arrived.)
    expect(postmark.sent).toHaveLength(2)
  })

  it('approved by Murray isn’t said to be automatic', async () => {
    const { submit, change, read } = arrival()
    await submit({ location: '' })
    postmark.sent.length = 0
    await change({ [`${PATH}/s1/approved`]: '2026-10-06T13:00:00.000Z' })
    expect(read()).toMatchObject({ approvedBy: 'admin-1', competitionId: expect.any(String) })
    expect(read().autoApproved).toBeUndefined()
    expect(sentTemplates()).toEqual(['competition-submission-approved'])
  })

  it('under organisations they don’t run, makes them an admin of the ones Murray ticked as he approved it', async () => {
    const { rtdb, submit, change, read } = arrival()
    rtdb.write({ 'organisations/o1/name': 'RSOBHD Calgary', 'organisations/o2/name': 'Banff Games' })
    await submit({}, { submittedBy: 'organiser-1', organisations: { o1: true, o2: true } })
    expect(read().approved).toBeUndefined()
    await change({ [`${PATH}/s1/approved`]: '2026-10-06T13:00:00.000Z', [`${PATH}/s1/adminOf`]: { o1: true } })
    expect(rtdb.read(`competitions/${read().competitionId}/organisations`)).toEqual({ o1: true, o2: true })
    expect(rtdb.read('organisations:permissions/o1/users/organiser-1')).toBe(true)
    expect(rtdb.read('users:permissions/organiser-1/organisations/o1')).toBe(true)
    expect(rtdb.read('organisations:permissions/o2/users/organiser-1')).toBeNull()
  })

  it('brings no organisations or registration in with its details', async () => {
    const { rtdb, submit, competitions } = arrival()
    rtdb.write({ 'organisations/o1/name': 'RSOBHD Calgary' })
    await submit({
      organisations: { o1: true },
      entriesRegistration: { competitionId: 'c9', organisationId: 'o1', revision: 1 },
      entriesRegistrationReleasedBinding: 'b1',
    })
    const [[, competition]] = competitions()
    expect(competition).toEqual({ ...SUBMISSION.competition, submissionId: 's1' })
  })

  it('emails no one but Murray when its contact isn’t one address', async () => {
    const { submit, read } = arrival()
    await submit({}, { contact: { name: 'Morag Fraser', email: 'a@example.test, b@example.test' } })
    expect(read().competitionId).toEqual(expect.any(String))
    expect(postmark.sent.map((e) => [e.To, e.ReplyTo])).toEqual([['admin@scotdance.app', undefined]])
  })
})

describe('from the v4 app', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-06T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('returns to Entries only after review has created the organisation and granted both permissions', async () => {
    const { submit, change, read, rtdb } = arrival()
    await submit({}, { origin: 'https://scotdance.app', returnTo: 'entries', newOrganisations: { new: { name: 'Coastal Highland Dancing Association' } } })
    expect(read().entriesReady).toBeUndefined()
    expect(read().approved).toBeUndefined()
    postmark.sent.length = 0
    await change({ [`${PATH}/s1/approved`]: '2026-10-06T13:00:00.000Z' })
    const submission = read()
    expect(submission.entriesReady).toBe(true)
    const organisationId = Object.keys(submission.organisationIds)[0]
    expect(rtdb.read(`organisations:permissions/${organisationId}/users/organiser-1`)).toBe(true)
    expect(rtdb.read(`users:permissions/organiser-1/competitions/${submission.competitionId}`)).toBe(true)
    expect(postmark.sent[0].TemplateModel.admin.link).toBe(`https://entries.scotdance.app/organise?competition=${submission.competitionId}&refresh=1`)
  })

  it('never treats an arbitrary return address as an Entries return intent', async () => {
    const { submit, read } = arrival()
    await submit({}, { origin: 'https://scotdance.app', returnTo: 'https://evil.test/phishing' })
    expect(read().entriesReady).toBeUndefined()
    expect(postmark.sent[0].TemplateModel.admin.link).toBe(`https://scotdance.app/competitions/${read().competitionId}/manage`)
  })

  it('gets the v4 emails, linking to scotdance.app', async () => {
    const prod = arrival()
    await prod.submit({}, { origin: 'https://scotdance.app' })
    const [[competitionId]] = prod.competitions()
    expect(sentTemplates()).toEqual(['submission-approved', 'admin-submission-auto-approved'])
    for (const email of postmark.sent) {
      expect(email.TemplateModel).toMatchObject({ app: { url: 'https://scotdance.app', host: 'scotdance.app', preview: null } })
      expect(email.TemplateModel.admin.link).toBe(`https://scotdance.app/competitions/${competitionId}/manage`)
    }
  })

  it('from a store app (or anywhere else), links to scotdance.app too', async () => {
    const { submit } = arrival()
    await submit({}, { origin: 'capacitor://localhost' })
    expect(sentTemplates()).toEqual(['submission-approved', 'admin-submission-auto-approved'])
    expect(postmark.sent[0].TemplateModel.app.url).toBe('https://scotdance.app')
  })

  it('rejected with a reply, gets the v4 note', async () => {
    const { rtdb, change } = setup()
    rtdb.write({ [`${PATH}/s1/origin`]: 'https://scotdance.app' })
    await change(rejectedWith({ reply: 'Hi' }))()
    expect(sentTemplates()).toEqual(['submission-rejected'])
  })

  it('is tagged by template, with no tracking', async () => {
    const { submit } = arrival()
    await submit({}, { origin: 'https://scotdance.app' })
    expect(postmark.sent[0]).toMatchObject({ Tag: 'submission-approved', TrackOpens: false, TrackLinks: 'None' })
  })
})

describe('the email’s model', () => {
  it('keeps the reply as typed, and starts the inbox preview with it', () => {
    const long = 'x'.repeat(130)
    expect(replyModel(`${long}\nmore`).preview).toBe(`${'x'.repeat(119)}…`)
    expect(replyModel(`${'x'.repeat(118)}🙂🙂🙂`).preview).toBe(`${'x'.repeat(118)}🙂…`)
    expect(replyModel('  One\r\n  two \n \nThree  ')).toEqual({
      paragraphs: [{ lines: ['One', 'two'] }, { lines: ['Three'] }],
      text: 'One\ntwo\n\nThree',
      preview: 'One two',
    })
  })

  it('writes what was submitted as it can', () => {
    expect(summary({ date: '2027-08-27', venue: 'Hall', location: 'Perth' })).toEqual({ date: 'Friday 27 August 2027', where: 'Hall, Perth', tile: { month: 'Aug', day: '27', year: '2027' } })
    expect(summary({ date: '2026-09-05' }).tile).toEqual({ month: 'Sep', day: '5', year: '2026' })
    expect(summary({ date: 'soon', location: ' Perth ' })).toEqual({ date: null, where: 'Perth', tile: null })
    expect(summary(undefined)).toEqual({ date: null, where: null, tile: null })
  })
})

// Another competition that weekend (ADR 0009): the second submission names
// the first (`linkedTo`), and whichever is approved second links their
// competitions, the first as the main one.
describe('a weekend’s two', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-06T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  const SAT = { ...SUBMISSION, competition: { ...SUBMISSION.competition, name: 'Cowal Games Saturday', date: '2027-08-28' } }
  const SUN = { ...SUBMISSION, competition: { ...SUBMISSION.competition, name: 'Cowal Games Sunday', date: '2027-08-29', venue: 'Dunoon Grammar' }, linkedTo: 's1' }
  const competitionOf = (a: ReturnType<typeof arrival>, id: string) => a.read(id).competitionId as string
  const linkOf = (a: ReturnType<typeof arrival>, competitionId: string) => {
    const linkId = a.rtdb.read(`competitionLinks:of/${competitionId}`)
    return linkId ? { linkId, ...a.rtdb.read(`competitionLinks/${linkId}`) } : null
  }

  it('are linked when the second is approved, the first as the main one, keeping the second’s own venue', async () => {
    const a = arrival()
    a.rtdb.write({ [`${PATH}/s1`]: SAT })
    await a.settle('organiser-1')
    expect(linkOf(a, competitionOf(a, 's1'))).toBeNull()
    a.rtdb.write({ [`${PATH}/s2`]: SUN })
    await a.settle('organiser-1')
    const [sat, sun] = [competitionOf(a, 's1'), competitionOf(a, 's2')]
    expect(linkOf(a, sun)).toEqual({ linkId: expect.any(String), primary: sat, competitions: { [sat]: true, [sun]: true } })
    expect(a.rtdb.read(`competitions/${sun}/venue`)).toBe('Dunoon Grammar')
    // (Its venue is its own, so that part isn't shared.)
    expect(a.rtdb.read(`competitionLinks:sync/${sun}/venue`)).toBeNull()
    expect(a.read('s2').linked).toEqual(expect.any(String))
  })

  it('are linked the same when the first is approved second', async () => {
    const a = arrival()
    // The first waits for a look.
    a.rtdb.write({ [`${PATH}/s1`]: { ...SAT, competition: { ...SAT.competition, name: 'COWAL GAMES SATURDAY' } } })
    await a.settle('organiser-1')
    a.rtdb.write({ [`${PATH}/s2`]: SUN })
    await a.settle('organiser-1')
    expect(a.read('s1').approved).toBeUndefined()
    expect(linkOf(a, competitionOf(a, 's2'))).toBeNull()
    await a.change({ [`${PATH}/s1/approved`]: '2026-10-06T13:00:00.000Z' })
    const [sat, sun] = [competitionOf(a, 's1'), competitionOf(a, 's2')]
    expect(linkOf(a, sat)).toMatchObject({ primary: sat, competitions: { [sat]: true, [sun]: true } })
  })

  it('approved at the same moment are linked once', async () => {
    const a = arrival()
    a.rtdb.write({ [`${PATH}/s1`]: { ...SAT, competition: { ...SAT.competition, location: '' } }, [`${PATH}/s2`]: { ...SUN, competition: { ...SUN.competition, location: '' } } })
    await a.settle('organiser-1')
    a.rtdb.write({ [`${PATH}/s1/approved`]: '2026-10-06T13:00:00.000Z', [`${PATH}/s2/approved`]: '2026-10-06T13:00:00.000Z' })
    await a.settleTogether('admin-1')
    const [sat, sun] = [competitionOf(a, 's1'), competitionOf(a, 's2')]
    expect(Object.keys(a.rtdb.read('competitionLinks'))).toHaveLength(1)
    expect(linkOf(a, sun)).toMatchObject({ primary: sat, competitions: { [sat]: true, [sun]: true } })
  })

  it('aren’t linked when the first isn’t the same person’s', async () => {
    const a = arrival()
    a.rtdb.write({ [`${PATH}/s1`]: SAT })
    await a.settle('someone-else')
    a.rtdb.write({ [`${PATH}/s2`]: SUN })
    await a.settle('organiser-1')
    expect(a.read('s2').competitionId).toEqual(expect.any(String))
    expect(a.rtdb.read('competitionLinks')).toBeNull()
    expect(a.read('s2').linked).toBeUndefined()
  })

  it('that can’t be linked are left unlinked, saying why, and the approval stands', async () => {
    // The first's competition deleted since.
    const gone = arrival()
    gone.rtdb.write({ [`${PATH}/s1`]: SAT })
    await gone.settle('organiser-1')
    gone.rtdb.write({ [`competitions/${competitionOf(gone, 's1')}`]: null })
    gone.rtdb.write({ [`${PATH}/s2`]: SUN })
    await gone.settle('organiser-1')
    expect(gone.read('s2')).toMatchObject({ competitionId: expect.any(String), notLinked: 'That competition isn’t there any more.' })
    expect(gone.read('s2').linked).toBeUndefined()
    expect(sentTemplates()).toContain('competition-submission-approved')

    // Both linked with others already.
    const taken = arrival()
    taken.rtdb.write({
      'competitions/c1': { name: 'Saturday', date: '2027-08-28' },
      'competitions/c2': { name: 'Sunday', date: '2027-08-29' },
      'competitions/x': { name: 'Friday', date: '2027-08-27' },
      'competitions/y': { name: 'Monday', date: '2027-08-30' },
      'competitionLinks/l1': { primary: 'x', competitions: { x: true, c1: true } },
      'competitionLinks/l2': { primary: 'y', competitions: { y: true, c2: true } },
      'competitionLinks:of': { x: 'l1', c1: 'l1', y: 'l2', c2: 'l2' },
      [`${PATH}/s1`]: { ...SAT, submittedBy: 'organiser-1', competitionId: 'c1' },
      [`${PATH}/s2`]: { ...SUN, submittedBy: 'organiser-1', competitionId: 'c2' },
    })
    await taken.submissions.link({ secondId: 's2', second: taken.read('s2'), secondCompetition: 'c2', first: taken.read('s1'), firstCompetition: 'c1' })
    expect(taken.read('s2').notLinked).toMatch(/Both are linked with others already/)
    expect(taken.rtdb.read('competitionLinks:of')).toEqual({ x: 'l1', c1: 'l1', y: 'l2', c2: 'l2' })
  })
})
