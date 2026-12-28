import { expect, test } from '@playwright/test'
import { dbGet, dbRemove, dbSet, ensureUser, grantCompetition, uid } from './support/emulator'
import { callTool, type Json } from './support/mcp'
import { retry } from './support/retry'
import { isoDay, removeCompetition, seedCompetition, type SeededCompetition } from './support/seed'

// The jobs an organiser hands an assistant from paper (ADR 0018), run over MCP against the emulators with made-up
// data: a competition's info sheet, a schedule grid, and a results sheet. No browser and no app, so `npm run e2e:mcp`
// can run them on a stack of its own. The map pin comes from the emulators' stand-in for Google
// (functions/src/utility/geocode.ts).

test.skip(({ isMobile }) => isMobile, 'Functions only: no need to run per device')
test.describe.configure({ mode: 'serial' })
// (add_competition waits a few seconds for the submission trigger, and one functions worker serves every spec beside this)
test.setTimeout(120_000)

let comp: SeededCompetition
let person = ''

const call = (name: string, args: Json = {}) => callTool(person, name, { competition: comp.id, ...args })
const info = () => dbGet<Json>(`competitions/${comp.id}`)
const data = (p: string) => `competitions:data/${comp.id}/${p}`
const group = (suffix: string) => comp.groups.find((g) => g.id.endsWith(`-grp-${suffix}`))!

test.beforeAll(async () => {
  comp = await retry(() => seedCompetition({ dancersPerGroup: 6, resultsForGroups: 0 }))
  person = await ensureUser(`${uid('mcp-jobs')}@example.test`)
  await grantCompetition(person, comp.id)
})
test.afterAll(async () => {
  if (comp) {
    await retry(() => removeCompetition(comp.id))
    await dbRemove(`competitions:changes/${comp.id}`)
  }
  await dbRemove(`users:changes/${person}`)
  await dbRemove(`users:permissions/${person}`)
})

test('info sheet: the venue and address go in and the map pin follows them', async () => {
  const before = await info()
  const out = await call('update_competition', {
    venue: 'Thistle Community Hall',
    space: 'Main Hall',
    address: '12 Made Up Row',
    location: 'Calgary, AB',
    description: 'Doors open at 8:00 am.',
  })
  expect(out.isError, out.text).toBe(false)
  expect(out.data.summary).toMatch(/moved the map pin to Thistle Community Hall, 12 Made Up Row, Calgary, AB\.$/)
  expect(out.data.warnings).toBeUndefined()
  const now = await info()
  expect([now.venue, now.space, now.address, now.location]).toEqual(['Thistle Community Hall', 'Main Hall', '12 Made Up Row', 'Calgary, AB'])
  expect([now.lat, now.lng]).not.toEqual([before.lat, before.lng])
  expect([now.country, now.region, now.locality]).toEqual(['CA', 'AB', 'Calgary'])
  expect((await call('get_competition')).data).toMatchObject({ venue: 'Thistle Community Hall', onMap: true })

  // Another address, another pin
  const again = await call('update_competition', { address: '40 Invented Avenue' })
  expect(again.data.summary).toMatch(/moved the map pin/)
  const moved = await info()
  expect([moved.lat, moved.lng]).not.toEqual([now.lat, now.lng])

  // One that can't be found: the words are saved, the pin stays, and the reply says so
  const lost = await call('update_competition', { address: '9 Nowhere Lane' })
  expect(lost.isError, lost.text).toBe(false)
  expect(lost.data.warnings[0]).toMatch(/map pin was not moved/)
  expect(await info()).toMatchObject({ address: '9 Nowhere Lane', lat: moved.lat, lng: moved.lng })

  // Undo takes the pin back with the words
  for (const change of [lost, again, out]) expect((await call('undo_change', { change: change.data.change })).isError).toBe(false)
  expect(await info()).toMatchObject({ venue: before.venue, address: before.address, lat: before.lat, lng: before.lng })
})

test('info sheet: the registration link and dates go in, as the form takes them', async () => {
  const out = await call('update_competition', { registrationUrl: 'example.com/enter', registrationOpens: '2027-01-05T09:00', registrationCloses: '2027-03-01T23:59' })
  expect(out.isError, out.text).toBe(false)
  expect(await info()).toMatchObject({ registrationURL: 'example.com/enter', registrationStart: '2027-01-05T09:00', registrationEnd: '2027-03-01T23:59' })
  const read = await call('get_competition')
  expect(read.data.registration).toMatchObject({ url: 'example.com/enter' })
  expect(read.data.registration.managedIn).toBeUndefined()

  for (const bad of ['2027-02-30T10:00', '2027-03-01', 'March 1st']) {
    const refused = await call('update_competition', { registrationCloses: bad })
    expect(refused.isError, bad).toBe(true)
    expect(refused.text).toMatch(/is not a date and time/)
  }
  const cleared = await call('update_competition', { registrationCloses: null })
  expect(cleared.isError, cleared.text).toBe(false)
  expect((await info()).registrationEnd).toBeUndefined()
})

test('info sheet: registration that ScotDance Entries manages is refused with where to change it', async () => {
  await dbSet(`competitions/${comp.id}/entriesRegistration`, { competitionId: comp.id, organisationId: 'o-made-up', targetId: comp.id, revision: 1 })
  const before = await info()
  const out = await call('update_competition', { venue: 'Somewhere Else', registrationCloses: '2027-03-02T23:59' })
  expect(out.isError).toBe(true)
  expect(out.text).toMatch(/managed in Entries.*entries\.scotdance\.app.*Nothing was changed/)
  expect(await info()).toEqual(before)
  expect((await call('get_competition')).data.registration.managedIn).toBe('ScotDance Entries')
  // The rest still goes in without them
  expect((await call('update_competition', { space: 'Gym' })).isError).toBe(false)
  await dbRemove(`competitions/${comp.id}/entriesRegistration`)
})

test('info sheet for a new competition: it is filed with its pin, and one that can’t be found says so', async () => {
  const tag = uid('t').slice(-6)
  await dbSet(`users/${person}`, { email: `${tag}@example.test`, displayName: 'Pat Organiser' })
  // A date that has passed is held for a person to look at, so nothing waits for an approval or makes a competition:
  // the pin is in what was filed, which an approval copies as it is
  const sheet = { country: 'CA', date: isoDay(-3), town: 'Red Deer, AB', acceptsAsIs: true }
  const out = await callTool(person, 'add_competition', { ...sheet, name: `Thistle Spring Games ${tag}`, venue: 'Thistle Community Hall', address: '12 Made Up Row' })
  expect(out.isError, out.text).toBe(false)
  expect(out.data.summary).toMatch(/^Sent\./)
  expect(out.data.pin).toBe('on the map at Thistle Community Hall, 12 Made Up Row, Red Deer, AB, Canada')
  const path = `competitions:submissions/${out.data.submission}`
  expect((await dbGet<Json>(path)).competition).toMatchObject({ venue: 'Thistle Community Hall', address: '12 Made Up Row', country: 'CA', region: 'AB', locality: 'Calgary', lat: expect.any(Number), lng: expect.any(Number) })

  const lost = await callTool(person, 'add_competition', { ...sheet, date: isoDay(-4), name: `Thistle Autumn Games ${tag}`, venue: 'Nowhere Hall' })
  expect(lost.isError, lost.text).toBe(false)
  expect(lost.data.pin).toMatch(/^missing: the place could not be found/)
  const lostPath = `competitions:submissions/${lost.data.submission}`
  expect((await dbGet<Json>(lostPath)).competition.lat).toBeUndefined()

  for (const p of [path, lostPath]) await dbRemove(p)
  await dbRemove(`users/${person}`)
})

test('schedule grid: a day is saved and reads back the same', async () => {
  const [fling] = comp.dances
  const out = await call('save_schedule', {
    days: [{
      name: 'Monday',
      date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      sessions: [{
        name: 'Morning',
        events: [
          { name: 'Registration', description: '8:00 am', dances: [{ name: 'Check-in' }] },
          { name: 'Novice', description: '9:00 am', dances: [{ dance: 'Highland Fling', platforms: [{ platform: 'Platform A', ageGroups: [group('22').id, group('21').id], judges: ['Aileen Robertson'] }] }] },
        ],
      }],
    }],
  })
  expect(out.isError, out.text).toBe(false)
  const dayId = out.data.days[0].id
  const day = (await call('get_schedule', { day: dayId })).data.days[0]
  expect(day.sessions[0].events.map((e: Json) => e.name)).toEqual(['Registration', 'Novice'])
  expect(day.sessions[0].events[1].dances[0]).toMatchObject({ danceId: fling.id, dance: 'Highland Fling (4)' })
  expect(day.sessions[0].events[1].dances[0].platforms[0].ageGroups).toHaveLength(2)
  // Sent back as read, nothing changes
  expect((await call('save_schedule', { days: [day] })).data.change).toBeUndefined()
  expect((await call('undo_change', { change: out.data.change })).isError).toBe(false)
  expect(Object.keys((await dbGet<Json>(data('schedule/days'))) ?? {})).not.toContain(dayId)
})

test('results sheet: placings with a tie, callbacks and an overall are saved by number', async () => {
  const g = group('22')
  const [fling] = comp.dances
  const mine = comp.dancers.filter((d) => d.groupId === g.id)
  const n = mine.map((d) => d.number)
  const out = await call('save_results', {
    rows: [
      { ageGroup: g.id, row: 'Highland Fling', numbers: [n[2], [n[0], n[1]], n[3]] },
      { ageGroup: g.id, row: 'callbacks', numbers: n.slice(0, 4) },
      { ageGroup: g.id, row: 'overall', numbers: [n[2]] },
    ],
  })
  expect(out.isError, out.text).toBe(false)
  expect(await dbGet(data(`results/${g.id}/${fling.id}`))).toEqual([mine[2].id, mine[0].id, `${mine[1].id}:tie`, mine[3].id])
  expect(await dbGet(data(`results/${g.id}/callbacks`))).toEqual(mine.slice(0, 4).map((d) => d.id))
  const read = await call('get_results', { ageGroup: g.id })
  expect(read.data.ageGroups[0].dances[0].numbers).toEqual([n[2], [n[0], n[1]], n[3]])
  const wrong = await call('save_results', { rows: [{ ageGroup: g.id, row: 'Highland Fling', numbers: ['9999'] }] })
  expect(wrong.isError).toBe(true)
  expect((await call('undo_change', { change: out.data.change })).isError).toBe(false)
  expect(await dbGet(data(`results/${g.id}`))).toBeNull()
})

test('info sheet: the town as typed, the registration number and the closing time read back', async () => {
  const out = await call('update_competition', { registrationCloses: '2027-10-10T22:00' })
  expect(out.isError, out.text).toBe(false)
  const read = (await call('get_competition')).data
  expect(read).toMatchObject({ town: 'Calgary, AB', registrationNumber: 'C-AB-CO-26-0001' })
  expect(read.registration.closes).toBe('2027-10-10T22:00')
  expect((await call('undo_change', { change: out.data.change })).isError).toBe(false)
})

test('info sheet for a new competition: an association that isn’t there yet says how to start it', async () => {
  await dbSet(`users/${person}`, { email: 'pat@example.test', displayName: 'Pat Organiser' })
  const out = await callTool(person, 'add_competition', { country: 'CA', date: isoDay(-3), name: 'Thistle Winter Games', town: 'Red Deer, AB', organisations: ['Made Up Dancing Association'], acceptsAsIs: true })
  expect(out.isError).toBe(true)
  expect(out.text).toMatch(/^No organisation matches “Made Up Dancing Association”\..*add the competition without it, then call create_organisation/)
  await dbRemove(`users/${person}`)
})

test('dances: steps typed into a name and a second spelling are saved as given, with a warning', async () => {
  const out = await call('save_dances', { dances: [{ name: 'Lilt (4)' }, { name: 'Seann Tribuhas', steps: '3&1' }, { name: 'Hornpipe', steps: '4' }] })
  expect(out.isError, out.text).toBe(false)
  expect(out.data.warnings).toEqual([
    '“Seann Tribuhas (3&1)” looks like the same dance as “Seann Triubhas (3&1)”. If it is, keep one and remove the other.',
    '“Lilt (4)” has its steps in its name. To fix, save it with the steps apart: name “Lilt”, steps “4”.',
  ])
  expect(out.data.created.map((c: Json) => c.name)).toEqual(['Lilt (4)', 'Seann Tribuhas (3&1)', 'Hornpipe (4)'])
  expect((await call('undo_change', { change: out.data.change })).isError).toBe(false)

  // Several are said in one sentence
  const more = await call('save_dances', { dances: [{ name: 'Flora (4)' }, { name: 'Laddie (4)' }] })
  expect(more.data.warnings).toEqual(['2 dances have their steps in their names (“Flora (4)”, “Laddie (4)”). To fix, save each with the steps apart: name “Flora”, steps “4”.'])
  expect((await call('undo_change', { change: more.data.change })).isError).toBe(false)
})

test('schedule grid: a dance under another spelling is found, and names that match nothing are all said at once', async () => {
  const day = (dances: Json[]) => ({ days: [{ name: 'Tuesday', sessions: [{ name: 'Morning', events: [{ name: 'Novice', description: '845am', dances }] }] }] })
  const cell = (judge: string) => [{ platform: 'PLATFORM A', ageGroups: [group('22').id], judges: [judge] }]
  const wrong = await call('save_schedule', day([
    { dance: 'Sean Truibhas (3&1)', platforms: cell('Aileen Robertson') },
    { dance: 'Flora (4)', platforms: cell('A. Nobody') },
    { dance: 'Sword', platforms: [{ platform: 'Platform Z' }, { platform: 'Platform B', ageGroups: ['Novice 99 Years'] }] },
  ]))
  expect(wrong.isError).toBe(true)
  expect(wrong.text.split('\n')).toHaveLength(5)
  expect(wrong.text).toMatch(/^4 things to fix:\n- No dance matches “Flora \(4\)”\. They are: Highland Fling \(4\); .*\n- No judge matches “A\. Nobody”.*\n- No platform matches “Platform Z”.*\n- No age group matches “Novice 99 Years”/)
  expect(await dbGet(data('schedule/days'))).not.toBeNull()

  const out = await call('save_schedule', day([{ dance: 'Sean Truibhas (3&1)', platforms: cell('Aileen Robertson') }, { dance: 'Sword', platforms: cell('Iain Fraser') }]))
  expect(out.isError, out.text).toBe(false)
  const rows = (await call('get_schedule', { day: out.data.days[0].id })).data.days[0].sessions[0].events[0].dances
  expect(rows.map((r: Json) => r.dance)).toEqual(['Seann Triubhas (3&1)', 'Sword Dance (2&1)'])
  expect((await call('undo_change', { change: out.data.change })).isError).toBe(false)
})

test('results sheet: the sheet’s dance names find the age group’s own dances', async () => {
  const g = group('22')
  const other = group('21')
  const n = comp.dancers.filter((d) => d.groupId === g.id).map((d) => d.number)
  // A second Fling, at other steps, that this age group does not dance
  const six = await call('save_dances', { dances: [{ name: 'Fling', steps: '6', ageGroups: [other.id] }, { name: 'Lilt', steps: '4', ageGroups: [g.id] }] })
  expect(six.isError, six.text).toBe(false)
  expect(six.data.warnings).toBeUndefined()
  const out = await call('save_results', {
    rows: [
      { ageGroup: g.id, row: 'Fling', numbers: [n[0], n[1]] },
      { ageGroup: g.id, row: 'Sword', numbers: [n[1], n[0]] },
      { ageGroup: g.id, row: 'Seann Truibhas', numbers: [n[2]] },
      { ageGroup: g.id, row: 'Scottish Lilt', numbers: [n[3]] },
      { ageGroup: g.id, row: 'Highland Reel', numbers: [n[4]] },
    ],
  })
  expect(out.isError, out.text).toBe(false)
  expect(out.data.saved.map((r: Json) => r.row)).toEqual(['Highland Fling (4)', 'Sword Dance (2&1)', 'Seann Triubhas (3&1)', 'Lilt (4)', 'Reel'])

  // Every problem in one reply: a dance it has no name for, and a number that isn't there
  const wrong = await call('save_results', {
    rows: [
      { ageGroup: g.id, row: 'Hornpipe', numbers: [n[0]] },
      { ageGroup: g.id, row: 'Fling', numbers: ['9999'] },
      { ageGroup: g.id, row: 'Fling (6)', numbers: [n[0]] },
    ],
  })
  expect(wrong.isError).toBe(true)
  const lines = wrong.text.split('\n')
  expect(lines[0]).toBe('3 things to fix:')
  expect(lines[1]).toMatch(/has no dance called “Hornpipe”\. It dances: .*Highland Fling \(4\); Sword Dance \(2&1\); Seann Triubhas \(3&1\); Reel\b/)
  expect(lines[1]).not.toMatch(/Fling \(6\)/)
  expect(lines[2]).toMatch(/^- 9999 is not an entry in /)
  expect(lines[3]).toMatch(/doesn’t dance Fling \(6\) \(it is danced by /)

  for (const change of [out, six]) expect((await call('undo_change', { change: change.data.change })).isError).toBe(false)
})

test('results sheet: an age group with no entries says the entries go in first', async () => {
  const added = await call('save_dances', { ageGroups: [{ category: 'Premier', name: '21 & Over' }] })
  const empty = added.data.created[0].id
  const on = await call('save_dances', { dances: [{ id: comp.dances[0].id, ageGroups: 'all' }] })
  const second = (await call('save_dances', { ageGroups: [{ category: 'Premier', name: '30 & Over' }] })).data
  const out = await call('save_results', { rows: [{ ageGroup: empty, row: 'callbacks', numbers: ['501', '502'] }, { ageGroup: empty, row: 'Highland Fling', numbers: ['501'] }] })
  expect(out.isError).toBe(true)
  const both = await call('save_results', { rows: [{ ageGroup: empty, row: 'callbacks', numbers: ['501'] }, { ageGroup: second.created[0].id, row: 'callbacks', numbers: ['601'] }] })
  expect(both.text).toMatch(/^Premier 21 & Over and Premier 30 & Over have no entries yet, so nobody can be placed\. Entries go in first/)
  expect((await call('undo_change', { change: second.change })).isError).toBe(false)
  expect(out.text).toBe('Premier 21 & Over has no entries yet, so nobody can be placed. Entries go in first: save_dancers for a few, or draft_dancers for a whole list, which the organiser checks and imports in the app.')
  for (const change of [on, added]) expect((await call('undo_change', { change: change.data.change })).isError).toBe(false)
})

test('results sheet: a plain “Reel” is the one reel the age group dances, and the reply says which', async () => {
  const g = group('22')
  const n = comp.dancers.filter((d) => d.groupId === g.id).map((d) => d.number)
  const reel = comp.dances.find((d) => d.name === 'Reel')!
  const others = comp.groups.filter((x) => x.id !== g.id).map((x) => x.id)
  const set = await call('save_dances', { dances: [{ id: reel.id, ageGroups: others }, { name: 'Strathspey & Half Tulloch', ageGroups: [g.id] }] })
  expect(set.isError, set.text).toBe(false)

  const out = await call('save_results', { rows: [{ ageGroup: g.id, row: 'Reel', numbers: [n[0], n[1]] }] })
  expect(out.isError, out.text).toBe(false)
  expect(out.data.saved.map((r: Json) => r.row)).toEqual(['Strathspey & Half Tulloch'])
  expect(out.data.warnings).toContain('“Reel” was read as Strathspey & Half Tulloch, the one reel danced by Novice 9 & 10 Years.')

  // Two reels: it could be either, so it is refused with both
  const two = await call('save_dances', { dances: [{ name: 'Reel of Tulloch', ageGroups: [g.id] }] })
  const wrong = await call('save_results', { rows: [{ ageGroup: g.id, row: 'Highland Reel', numbers: [n[0]] }] })
  expect(wrong.isError).toBe(true)
  expect(wrong.text).toBe(`Novice 9 & 10 Years dances more than one reel, so “Highland Reel” could be any of them: Strathspey & Half Tulloch; Reel of Tulloch. Name the one.`)

  for (const change of [two, out, set]) expect((await call('undo_change', { change: change.data.change })).isError).toBe(false)
})
