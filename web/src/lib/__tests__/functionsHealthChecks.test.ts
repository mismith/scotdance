// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { daysInWords, lastDay, resultsToFinish, setupToFinish, standIns } from '@shared/healthChecks'
import { pushIdTime } from '@shared/util'
import { FakeRtdb } from './fakeRtdb'

// The competition checks (functions/src/healthChecks.ts, ADR 0023): what's
// missing before and after a competition, when each email goes out, who gets
// it, and that nobody gets one twice. Postmark is stubbed: each email that
// would go out lands in `postmark.sent`.

/** Database values: untyped JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const postmark = vi.hoisted(() => ({ sent: [] as Json[], fail: null as null | ((m: Json) => unknown) }))
vi.mock('../../../../functions/src/utility/email', () => ({
  getPostmark: () => ({
    async sendEmailWithTemplate(message: Json) {
      const err = postmark.fail?.(message)
      if (err) throw err
      postmark.sent.push(message)
      return { MessageID: 'stub' }
    },
  }),
}))
const { runHealthChecks } = await import('../../../../functions/src/healthChecks')

const HALIFAX = { lat: 44.65, lng: -63.57 } // UTC-4, or -3 in summer
const PORTLAND = { lat: 45.52, lng: -122.68 } // UTC-8, or -7 in summer
/** 9:10 in Halifax (winter) on a day. */
const at = (day: string, utcHour = 13) => Date.parse(`${day}T${String(utcHour).padStart(2, '0')}:10:00Z`)
const JUDGE = { s1: { type: 'Judge', firstName: 'Ailsa', lastName: 'Grant' } }

const group = (id: string) => ({ [id]: true })
/** Two age groups with dancers, two dances each, all entered. */
const finished = (): Json => ({
  staff: JUDGE,
  categories: { k1: { name: 'Premier' }, k2: { name: 'Primary' } },
  groups: { g1: { name: '12 & Under 14', categoryId: 'k1', _order: 0 }, g2: { name: '4 & Under 7', categoryId: 'k2', _order: 1 } },
  dances: { d1: { name: 'Fling', steps: 4, groupIds: { ...group('g1'), ...group('g2') }, _order: 0 }, d2: { name: 'Sword', groupIds: group('g1'), _order: 1 } },
  dancers: { e1: { groupId: 'g1' }, e2: { groupId: 'g2' } },
  results: { g1: { d1: ['e1'], d2: ['e1'], overall: ['e1'] }, g2: { d1: ['e2'] } },
})

function setup(competitions: Json, data: Json = {}, more: Json = {}) {
  const rtdb = new FakeRtdb()
  const ids = Object.keys(competitions)
  rtdb.data = {
    competitions,
    'competitions:data': data,
    'competitions:permissions': Object.fromEntries(ids.map((id) => [id, { users: { a1: true } }])),
    ...more,
  }
  const users: Json = { a1: { email: 'morag@example.test' }, a2: { email: 'iain@example.test' }, off: { email: 'off@example.test', disabled: true }, blank: {} }
  const auth = {
    async getUser(uid: string) {
      if (!users[uid]) throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' })
      return users[uid]
    },
  }
  const run = (now: number, emulated = false) => runHealthChecks({ db: rtdb.ref() as never, name: 'ScotDance.app', email: 'admin@scotdance.app' }, auth, emulated, now)
  return { rtdb, run }
}
const open = (more: Json = {}): Json => ({ name: 'Maple Leaf Open', date: '2027-03-13', venue: 'Memorial Hall', location: 'Exampleton', ...HALIFAX, ...more })
const titles = (m = postmark.sent[0]) => m.TemplateModel.sections.flatMap((s: Json) => s.items.map((i: Json) => i.title))
/** Every hour from one time to another. */
const hourly = async (run: (now: number) => Promise<void>, from: number, to: number) => {
  for (let t = from; t <= to; t += 3_600_000) await run(t)
}

beforeEach(() => {
  postmark.sent.length = 0
  postmark.fail = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('what’s missing', () => {
  it('before: not listed, no judges, and the piper only with the judges', () => {
    expect(setupToFinish({ listed: true }, JUDGE)).toEqual({ unlisted: false, judges: false, piper: false })
    expect(setupToFinish({}, { p: { type: 'Piper' }, s: { type: 'Sponsor' } })).toEqual({ unlisted: true, judges: true, piper: false })
    expect(setupToFinish({ listed: true }, null)).toEqual({ unlisted: false, judges: true, piper: true })
    expect(setupToFinish({}, null, { visibility: true, staff: true })).toEqual({ unlisted: false, judges: false, piper: false })
  })

  it('after: nothing once it’s all in, or marked as having none', () => {
    const data = finished()
    expect(resultsToFinish(data)).toEqual([])
    data.results.g1.d2 = false
    delete data.results.g1.overall // many never give one
    expect(resultsToFinish(data)).toEqual([])
  })

  it('after: stand-ins, missing dances and untouched age groups, by name', () => {
    const data = finished()
    data.results.g1.d1 = ['reverse:2', 'e1', '1700000000000:tie']
    delete data.results.g1.d2
    delete data.results.g2
    data.groups.g3 = { name: 'No dancers', categoryId: 'k1' }
    expect(resultsToFinish(data)).toEqual([
      { kind: 'stand-in', label: 'Premier 12 & Under 14: Fling (4)', groupId: 'g1', danceId: 'd1' },
      { kind: 'dance', label: 'Premier 12 & Under 14: Sword', groupId: 'g1', danceId: 'd2' },
      { kind: 'group', label: 'Primary 4 & Under 7', groupId: 'g2' },
    ])
  })

  it('after: a stand-in in a trophy event or the judges’ points counts too', () => {
    const data = finished()
    data.trophyEvents = { t1: { name: 'Dancer of the Day', groupIds: { g1: true } } }
    data.results.t1 = { overall: ['1700000000000'] }
    data.points = { g1: { d2: { s1: ['1700000000001'] } } }
    expect(standIns(data)).toEqual([{ groupId: 'g1', danceId: 'd2' }, { groupId: 't1', danceId: 'overall' }])
    expect(resultsToFinish(data).map((r) => r.label)).toEqual(['Premier 12 & Under 14: Sword', 'Dancer of the Day'])
  })

  it('after: one line when there’s nothing at all, and none when results are hidden or nobody entered', () => {
    const data = finished()
    expect(resultsToFinish({ ...data, results: undefined }).map((r) => r.kind)).toEqual(['all'])
    expect(resultsToFinish({ ...data, results: false })).toEqual([])
    expect(resultsToFinish({ ...data, results: undefined, dancers: undefined })).toEqual([])
  })

  it('reads the last day as the app does', () => {
    expect(lastDay('2027-03-13')).toBe('2027-03-13')
    expect(lastDay('2027-02-27', [null, null])).toBe('2027-02-28')
    expect(lastDay('2027-03-13', ['2027-03-13', '2027-03-16'])).toBe('2027-03-16')
    expect(lastDay('2027-03-13', ['2019-01-01'])).toBe('2027-03-13')
  })

  it('knows when a push id was made, and says days plainly', () => {
    expect(new Date(pushIdTime('-JhLeOlGIEjaIOFHR0xd')!).getUTCFullYear()).toBe(2015)
    expect(pushIdTime('cowal')).toBeNull()
    expect([14, 7, 5].map(daysInWords)).toEqual(['2 weeks', 'a week', '5 days'])
  })
})

describe('the email before', () => {
  it('goes out once, at 9 in the morning there, two weeks ahead', async () => {
    const { run } = setup({ c1: open() })
    await hourly(run, at('2027-02-26', 0), at('2027-02-27', 12))
    expect(postmark.sent).toHaveLength(0)
    await run(at('2027-02-27', 13))
    expect(postmark.sent).toHaveLength(1)
    expect(postmark.sent[0]).toMatchObject({ To: 'morag@example.test', TemplateAlias: 'competition-check-before' })
    expect(postmark.sent[0].TemplateModel).toMatchObject({
      subject: 'Maple Leaf Open is 2 weeks away',
      intro: 'A couple of things to check before then:',
      remove: { link: 'https://scotdance.app/competitions/c1/manage/details#delete' },
      settings: { link: 'https://scotdance.app/settings?checks' },
    })
    expect(titles()).toEqual(['List it', 'Add the judges and piper'])
    // Not again, whatever changes before the day.
    await hourly(run, at('2027-02-27', 14), at('2027-03-13', 23))
    expect(postmark.sent).toHaveLength(1)
  })

  it('follows the clock where it’s held, and Toronto’s without coordinates', async () => {
    const west = setup({ c1: open(PORTLAND) })
    await west.run(at('2027-02-27', 16)) // 8:10
    expect(postmark.sent).toHaveLength(0)
    await west.run(at('2027-02-27', 17))
    expect(postmark.sent).toHaveLength(1)
    const nowhere = setup({ c1: open({ lat: null, lng: null }) })
    await nowhere.run(at('2027-02-27', 13)) // 8:10
    expect(postmark.sent).toHaveLength(1)
    await nowhere.run(at('2027-02-27', 14))
    expect(postmark.sent).toHaveLength(2)
  })

  it('says nothing when all is well, even if that changes later', async () => {
    const { rtdb, run } = setup({ c1: open({ listed: true }) }, { c1: { staff: JUDGE } })
    await run(at('2027-02-27'))
    rtdb.write({ 'competitions/c1/listed': false })
    await hourly(run, at('2027-02-28', 0), at('2027-03-13', 0))
    expect(postmark.sent).toHaveLength(0)
  })

  it('lets a new one settle for a week, and leaves it when it’s then too close', async () => {
    // Push ids made on 1 March and 6 March 2027.
    const CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz'
    const idAt = (ms: number) => {
      let id = ''
      for (let i = 0, t = ms; i < 8; i += 1, t = Math.floor(t / 64)) id = CHARS[t % 64] + id
      return `${id}AAAAAAAAAAAA`
    }
    const early = idAt(Date.parse('2027-03-01T12:00:00Z'))
    const late = idAt(Date.parse('2027-03-06T12:00:00Z'))
    const { run } = setup({ [early]: open({ name: 'Early' }), [late]: open({ name: 'Late' }) })
    await hourly(run, at('2027-03-01', 13), at('2027-03-08', 11))
    expect(postmark.sent).toHaveLength(0)
    await hourly(run, at('2027-03-08', 12), at('2027-03-13', 12))
    expect(postmark.sent.map((m) => m.TemplateModel.subject)).toEqual(['Early is 5 days away'])
  })
})

describe('the email after', () => {
  const missing = () => {
    const data = finished()
    delete data.results.g1.d2
    return data
  }

  it('goes out once, two days after, linking to each place', async () => {
    const { run } = setup({ c1: open() }, { c1: missing() })
    await hourly(run, at('2027-03-13', 12), at('2027-03-15', 11))
    expect(postmark.sent).toHaveLength(0)
    await hourly(run, at('2027-03-15', 12), at('2027-03-26', 12))
    expect(postmark.sent).toHaveLength(1)
    expect(postmark.sent[0].TemplateAlias).toBe('competition-check-after')
    expect(postmark.sent[0].TemplateModel).toMatchObject({ heading: 'A result to finish', subject: 'Maple Leaf Open: a result to finish', remove: null })
    expect(postmark.sent[0].TemplateModel.sections[0].items).toEqual([
      { title: 'Premier 12 & Under 14: Sword', detail: 'No results yet. Add them, or switch on No results', link: 'https://scotdance.app/competitions/c1/manage/results/g1/d2' },
    ])
  })

  it('waits for the schedule’s last day', async () => {
    const { run } = setup({ c1: open() }, { c1: { ...missing(), schedule: { days: { x: { date: '2027-03-13' }, y: { date: '2027-03-15' } } } } })
    await run(at('2027-03-15'))
    await run(at('2027-03-16'))
    expect(postmark.sent).toHaveLength(0)
    await run(at('2027-03-17'))
    expect(postmark.sent).toHaveLength(1)
  })

  it('says how to delete one with nothing entered', async () => {
    const { run } = setup({ c1: open() }, { c1: { ...finished(), results: null } })
    await run(at('2027-03-15'))
    expect(postmark.sent[0].TemplateModel).toMatchObject({ heading: 'Results to finish', intro: 'Here’s what’s left:', remove: { link: 'https://scotdance.app/competitions/c1/manage/details#delete' } })
  })

  it('skips old ones: nothing goes out for the past when this is switched on', async () => {
    const { run } = setup({ c1: open() }, { c1: missing() })
    await hourly(run, at('2027-03-23', 0), at('2027-03-25', 0))
    expect(postmark.sent).toHaveLength(0)
  })

  it('shortens a long list', async () => {
    const data = finished()
    for (let i = 0; i < 11; i += 1) data.dances[`x${i}`] = { name: `Extra ${i}`, groupIds: { g1: true } }
    const { run } = setup({ c1: open() }, { c1: data })
    await run(at('2027-03-15'))
    const [section] = postmark.sent[0].TemplateModel.sections
    expect(section.items).toHaveLength(8)
    expect(section.more).toEqual({ count: 3, link: 'https://scotdance.app/competitions/c1/manage/results' })
  })
})

describe('who gets it', () => {
  const users = (list: string[]) => ({ 'competitions:permissions': { c1: { users: Object.fromEntries(list.map((u) => [u, true])) } } })

  it('every admin, but not those who switched it off, or can’t get email', async () => {
    const { run } = setup({ c1: open() }, {}, { ...users(['a1', 'a2', 'off', 'blank', 'gone']), users: { a2: { emails: { checks: false } } } })
    await hourly(run, at('2027-02-27'), at('2027-02-27', 20))
    expect(postmark.sent.map((m) => m.To)).toEqual(['morag@example.test'])
  })

  it('tries again for just the ones that failed', async () => {
    const { run } = setup({ c1: open() }, {}, users(['a1', 'a2']))
    postmark.fail = (m) => (m.To === 'iain@example.test' ? new Error('timeout') : null)
    await run(at('2027-02-27'))
    postmark.fail = null
    await hourly(run, at('2027-02-27', 14), at('2027-02-28', 20))
    expect(postmark.sent.map((m) => m.To)).toEqual(['morag@example.test', 'iain@example.test'])
  })

  it('doesn’t keep trying an address that bounces', async () => {
    const { run } = setup({ c1: open() })
    let tries = 0
    postmark.fail = () => Object.assign(new Error('Inactive recipient'), { code: 406, tried: (tries += 1) })
    await hourly(run, at('2027-02-27'), at('2027-02-28', 20))
    expect(tries).toBe(1)
  })

  it('sends one when two runs overlap', async () => {
    const { run } = setup({ c1: open() }, {}, users(['a1', 'a2']))
    await Promise.all([run(at('2027-02-27')), run(at('2027-02-27'))])
    expect(postmark.sent.map((m) => m.To).sort()).toEqual(['iain@example.test', 'morag@example.test'])
  })

  it('carries on after a run that crashed', async () => {
    const { run } = setup({ c1: open() }, {}, { 'healthChecks:running': at('2027-02-27', 12) })
    await run(at('2027-02-27'))
    expect(postmark.sent).toHaveLength(1)
  })

  it('sends nothing from an emulator: it’s written down instead', async () => {
    const { rtdb, run } = setup({ c1: open() })
    await run(at('2027-02-27'), true)
    expect(postmark.sent).toHaveLength(0)
    expect(Object.values(rtdb.read('healthChecks:log') as Json)).toMatchObject([{ to: 'morag@example.test', alias: 'competition-check-before' }])
  })
})

describe('linked competitions', () => {
  const linked = (sync: Json = { sat: { staff: true, visibility: true } }) => ({
    competitionLinks: { L: { primary: 'fri', competitions: { fri: true, sat: true, gone: true } } },
    'competitionLinks:of': { fri: 'L', sat: 'L', gone: 'L' },
    'competitionLinks:sync': sync,
  })
  const pair = () => ({ fri: open({ name: 'Friday Open', date: '2027-03-12' }), sat: open({ name: 'Saturday Open' }) })

  it('share one email, and what’s shared is only said for the main one', async () => {
    const { run } = setup(pair(), {}, linked())
    await hourly(run, at('2027-02-26'), at('2027-03-11', 20))
    expect(postmark.sent).toHaveLength(1)
    expect(postmark.sent[0].TemplateModel.sections.map((s: Json) => s.name)).toEqual(['Friday Open'])
  })

  it('name each when they each have something', async () => {
    const { run } = setup(pair(), {}, linked({}))
    await hourly(run, at('2027-02-26'), at('2027-03-11', 20))
    expect(postmark.sent).toHaveLength(1)
    expect(postmark.sent[0].TemplateModel).toMatchObject({ subject: 'Friday Open and 1 linked competition are 2 weeks away', intro: 'A few things to check before then:', remove: { link: 'https://scotdance.app/manage' } })
    expect(postmark.sent[0].TemplateModel.sections.map((s: Json) => s.name)).toEqual(['Friday Open', 'Saturday Open'])
  })

  it('aren’t split between two overlapping runs', async () => {
    const { rtdb, run } = setup(pair(), {}, linked({}))
    await Promise.all([run(at('2027-02-26')), run(at('2027-02-26'))])
    expect(postmark.sent.map((m) => m.TemplateModel.sections.length)).toEqual([2])
    expect(rtdb.read('healthChecks:running')).toBeNull()
  })

  it('wait for the last one before saying what’s left', async () => {
    const left = () => ({ ...finished(), results: { g1: { d1: ['e1'] } } })
    const { run } = setup(pair(), { fri: left(), sat: left() }, linked())
    await run(at('2027-03-14'))
    expect(postmark.sent).toHaveLength(0)
    await run(at('2027-03-15'))
    await run(at('2027-03-16'))
    expect(postmark.sent).toHaveLength(1)
    expect(postmark.sent[0].TemplateModel.sections).toHaveLength(2)
  })

  it('tell each admin only about the ones they run', async () => {
    const { run } = setup(pair(), {}, { ...linked({}), 'competitions:permissions': { fri: { users: { a1: true } }, sat: { users: { a2: true } } } })
    await run(at('2027-02-26'))
    expect(postmark.sent.map((m) => [m.To, m.TemplateModel.sections.map((s: Json) => s.name)])).toEqual([
      ['morag@example.test', ['Friday Open']],
      ['iain@example.test', ['Saturday Open']],
    ])
  })
})

describe('the templates', () => {
  // A tag the function doesn't fill comes out blank in someone's inbox.
  it.each(['before', 'after'])('%s: uses only what the function sends', async (kind) => {
    const { run } = setup({ c1: open() }, { c1: { ...finished(), results: null } }, {})
    if (kind === 'before') await run(at('2027-02-27'))
    else await run(at('2027-03-15'))
    // (`before` has judges, so only "List it".)
    const model = postmark.sent[0].TemplateModel
    const root = `${process.cwd()}/../postmark/competition-check-${kind}`
    expect(existsSync(root)).toBe(true)
    const test = JSON.parse(readFileSync(`${root}/meta.json`, 'utf8')).TestRenderModel
    expect(Object.keys(test).sort()).toEqual(Object.keys(model).sort())
    const known = new Set<string>(['.'])
    const walk = (v: Json, path = '') => {
      if (Array.isArray(v)) v.forEach((x) => walk(x))
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          known.add(k)
          if (path) known.add(`${path}.${k}`)
          walk(x, k)
        }
    }
    walk(test)
    for (const file of ['content.html', 'content.txt']) {
      const tags = [...readFileSync(`${root}/${file}`, 'utf8').matchAll(/\{\{\s*(?:#each\s+|[#/^]\s*)?([\w.@]+)\s*\}\}/g)].map((m) => m[1]).filter((t) => t !== 'each')
      expect(tags.filter((t) => !known.has(t))).toEqual([])
    }
  })
})
