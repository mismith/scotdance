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
