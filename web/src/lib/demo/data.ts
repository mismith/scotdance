import { guessUserCountry } from '@/lib/locale'

// What the demo competition starts with (lib/demo/store): one day, dancing
// today, with the morning's results in and a few things left to do. Every
// name is invented. Written as the database stores it, so Manage reads it like
// any other: when what a competition holds changes, change it here too.

// prettier-ignore
const FIRST = ['Ava', 'Olivia', 'Emily', 'Sophie', 'Grace', 'Mia', 'Ella', 'Lucy', 'Ruby', 'Chloe', 'Amelia', 'Lily', 'Eilidh', 'Kirsty', 'Maeve', 'Rowan', 'Ailsa', 'Niamh', 'Iona', 'Skye', 'Harper', 'Nora', 'Clara', 'Elise', 'Sadie', 'Callum', 'Ewan', 'Rory', 'Fiona', 'Tessa', 'Brynn', 'Leah', 'Abby', 'Zoe', 'Erin', 'Kate', 'Mairi', 'Jess', 'Molly', 'Anna', 'Isobel', 'Catriona', 'Morven', 'Heather', 'Kayleigh', 'Megan', 'Holly', 'Robyn']
// prettier-ignore
const LAST = ['MacLeod', 'Campbell', 'Stewart', 'Robertson', 'Thomson', 'Anderson', 'Fraser', 'Reid', 'Ross', 'Grant', 'Kerr', 'Mackenzie', 'Sinclair', 'Munro', 'Cameron', 'Wallace', 'Paterson', 'Gordon', 'Hamilton', 'Murdoch', 'Baird', 'Drummond', 'Ogilvie', 'Lindsay', 'Chen', 'Patel', 'Nguyen', 'Kowalski', 'Dubois', 'Okafor', 'Buchanan', 'McIntyre', 'Galbraith', 'Forsyth', 'Lamont', 'Sutherland']

// Where it's held (the first town) and where everyone's from, by the device's
// time zone, or else its country. So it's roughly near them, with no need to
// ask where they are.
// prettier-ignore
const PLACES: Record<string, { country: string; towns: string[] }> = {
  CA: { country: 'CA', towns: ['Canmore, AB', 'Calgary, AB', 'Regina, SK', 'Edmonton, AB', 'Red Deer, AB', 'Kelowna, BC'] },
  'America/Vancouver': { country: 'CA', towns: ['Chilliwack, BC', 'Vancouver, BC', 'Victoria, BC', 'Nanaimo, BC', 'Kelowna, BC', 'Kamloops, BC'] },
  'America/Winnipeg': { country: 'CA', towns: ['Brandon, MB', 'Winnipeg, MB', 'Regina, SK', 'Selkirk, MB', 'Portage la Prairie, MB', 'Kenora, ON'] },
  'America/Toronto': { country: 'CA', towns: ['Guelph, ON', 'Toronto, ON', 'Ottawa, ON', 'Hamilton, ON', 'London, ON', 'Kingston, ON'] },
  'America/Halifax': { country: 'CA', towns: ['Truro, NS', 'Halifax, NS', 'Moncton, NB', 'New Glasgow, NS', 'Sydney, NS', 'Charlottetown, PE'] },
  US: { country: 'US', towns: ['Asheville, NC', 'Richmond, VA', 'Columbus, OH', 'Charlotte, NC', 'Atlanta, GA', 'Pittsburgh, PA'] },
  'America/Chicago': { country: 'US', towns: ['Madison, WI', 'Chicago, IL', 'Dallas, TX', 'Minneapolis, MN', 'Milwaukee, WI', 'St. Louis, MO'] },
  'America/Denver': { country: 'US', towns: ['Fort Collins, CO', 'Denver, CO', 'Salt Lake City, UT', 'Boulder, CO', 'Colorado Springs, CO', 'Albuquerque, NM'] },
  'America/Los_Angeles': { country: 'US', towns: ['Eugene, OR', 'Portland, OR', 'Sacramento, CA', 'Seattle, WA', 'San Diego, CA', 'Spokane, WA'] },
  GB: { country: 'GB', towns: ['Stirling', 'Edinburgh', 'Inverness', 'Glasgow', 'Perth', 'Aberdeen'] },
  IE: { country: 'IE', towns: ['Kilkenny', 'Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford'] },
  AU: { country: 'AU', towns: ['Ballarat, VIC', 'Melbourne, VIC', 'Sydney, NSW', 'Geelong, VIC', 'Brisbane, QLD', 'Adelaide, SA'] },
  'Australia/Sydney': { country: 'AU', towns: ['Newcastle, NSW', 'Sydney, NSW', 'Canberra, ACT', 'Wollongong, NSW', 'Orange, NSW', 'Maitland, NSW'] },
  'Australia/Brisbane': { country: 'AU', towns: ['Toowoomba, QLD', 'Brisbane, QLD', 'Gold Coast, QLD', 'Ipswich, QLD', 'Cairns, QLD', 'Townsville, QLD'] },
  'Australia/Adelaide': { country: 'AU', towns: ['Mount Gambier, SA', 'Adelaide, SA', 'Melbourne, VIC', 'Gawler, SA', 'Murray Bridge, SA', 'Victor Harbor, SA'] },
  'Australia/Perth': { country: 'AU', towns: ['Bunbury, WA', 'Perth, WA', 'Fremantle, WA', 'Mandurah, WA', 'Albany, WA', 'Geraldton, WA'] },
  NZ: { country: 'NZ', towns: ['Timaru', 'Christchurch', 'Auckland', 'Dunedin', 'Invercargill', 'Hamilton'] },
  ZA: { country: 'ZA', towns: ['Benoni', 'Johannesburg', 'Durban', 'Pretoria', 'Cape Town', 'Pietermaritzburg'] },
}
// American zones that would otherwise go by the device's language.
const ZONES: Record<string, string> = { 'America/New_York': 'US', 'America/Detroit': 'US', 'America/Phoenix': 'America/Denver' }
function near() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return PLACES[ZONES[zone] ?? zone] ?? PLACES[guessUserCountry() ?? 'CA'] ?? PLACES.CA
}

/** What it's called: after whoever's looking, when their name is known. */
export const demoName = (firstName: string | null) => (firstName ? `${firstName}’s Demo Championship` : 'Demo Championship')

const DANCES: [string, string, string][] = [
  ['pdb', 'Pas de Basque', ''],
  ['pdbhc', 'Pas de Basque & High Cuts', ''],
  ['fling', 'Highland Fling', '4'],
  ['sword', 'Sword Dance', '2&1'],
  ['seann', 'Seann Triubhas', '3&1'],
  ['reel', 'Highland Reel', ''],
]
// prettier-ignore
const CATEGORIES = [
  { key: 'pri', name: 'Primary', time: '9:00 am', dances: ['pdb', 'pdbhc'], groups: ['6 & Under', '7 & 8'], size: 6, done: true },
  { key: 'beg', name: 'Beginner', time: '9:45 am', dances: ['fling', 'sword', 'seann', 'reel'], groups: ['9 & Under', '10 & Over'], size: 8, done: true },
  { key: 'nov', name: 'Novice', time: '10:45 am', dances: ['fling', 'sword', 'seann', 'reel'], groups: ['10 & Under', '11 & Over'], size: 8, done: false },
  { key: 'pre', name: 'Premier', time: '1:00 pm', dances: ['fling', 'sword', 'seann', 'reel'], groups: ['12 & 13', '14 & Over'], size: 9, done: false },
]

function random(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
}

/** `date` is today's, YYYY-MM-DD. */
export function demoData(date: string, firstName: string | null = null) {
  const { country, towns } = near()
  const rand = random(17)
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
  const shuffled = <T>(xs: T[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x)

  const dances: Record<string, { name: string; steps?: string; _order: number; groupIds: Record<string, true> }> = {}
  DANCES.forEach(([key, name, steps], i) => (dances[key] = { name, ...(steps && { steps }), _order: i, groupIds: {} }))
  const categories: Record<string, object> = {}
  const groups: Record<string, object> = {}
  const dancers: Record<string, object> = {}
  const results: Record<string, Record<string, string[]>> = {}
  const draws: Record<string, Record<string, string[]>> = {}
  const events: Record<string, object> = {}
  const used = new Set<string>()
  let number = 100
  let order = 0

  CATEGORIES.forEach((c, ci) => {
    categories[c.key] = { name: c.name, _order: ci }
    const groupIds = c.groups.map((name, gi) => {
      const gid = `${c.key}-${gi}`
      groups[gid] = { name, categoryId: c.key, _order: order++ }
      for (const d of c.dances) dances[d].groupIds[gid] = true
      const ids: string[] = []
      for (let i = 0; i < c.size; i++) {
        let firstName: string, lastName: string
        do [firstName, lastName] = [pick(FIRST), pick(LAST)]
        while (used.has(`${firstName} ${lastName}`))
        used.add(`${firstName} ${lastName}`)
        const id = `dancer-${++number}`
        dancers[id] = { firstName, lastName, number: String(number), groupId: gid, location: pick(towns) }
        ids.push(id)
      }
      draws[gid] = Object.fromEntries(c.dances.map((d) => [d, shuffled(ids).map((id) => id.replace('dancer-', ''))]))
      const placed = () => shuffled(ids).slice(0, 6)
      if (c.done) results[gid] = Object.fromEntries([['callbacks', ids], ...c.dances.map((d) => [d, placed()]), ...(c.key === 'pri' ? [] : [['overall', placed()]])])
      else if (c.key === 'nov' && !gi) results[gid] = { callbacks: ids, fling: placed(), sword: placed() }
      return gid
    })
    events[`event-${c.key}`] = {
      order: ci < 3 ? ci : 0,
      name: c.name,
      description: c.time,
      dances: Object.fromEntries(
        c.dances.map((d, i) => [
          `event-${c.key}-${d}`,
          {
            danceId: d,
            order: i,
            platforms: Object.fromEntries(groupIds.map((g, pi) => [`platform-${pi}`, { orderedGroupIds: [g], orderedJudgeIds: [`judge-${pi}`] }])),
          },
        ]),
      ),
    }
  })
  const weekday = new Date(`${date}T12:00`).toLocaleDateString('en', { weekday: 'long' })
  // One late entry still to sort out: something for To fix to say.
  dancers['dancer-late'] = { firstName: 'Orla', lastName: 'Finch', number: String(++number), location: towns[0] }

  const block = (name: string, description: string, order: number, keys: string[]) => ({ name, description, order, events: Object.fromEntries(keys.map((k) => [`event-${k}`, events[`event-${k}`]])) })
  return {
    competition: { name: demoName(firstName), date, venue: 'Thistle Hall', location: towns[0], country, description: 'A made-up competition, for trying things out. Everyone in it is invented.', listed: false, published: false },
    data: {
      categories,
      groups,
      dances,
      dancers,
      platforms: { 'platform-0': { name: 'Platform A', _order: 0 }, 'platform-1': { name: 'Platform B', _order: 1 } },
      staff: {
        'judge-0': { firstName: 'Catriona', lastName: 'Bell', type: 'Judge', location: towns[1], _order: 0 },
        'judge-1': { firstName: 'Alasdair', lastName: 'Wyllie', type: 'Judge', location: towns[2], _order: 1 },
        'piper-0': { firstName: 'Duncan', lastName: 'MacRae', type: 'Piper', _order: 2 },
      },
      schedule: { days: { 'day-1': { name: weekday, date, order: 0, blocks: { am: block('Morning', '9:00 am', 0, ['pri', 'beg', 'nov']), pm: block('Afternoon', '1:00 pm', 1, ['pre']) } } } },
      draws,
      results,
    },
  }
}
