import { describe, expect, it } from 'vitest'
import {
  decodeText,
  gridFromSheet,
  gridFromText,
  guessColumns,
  hasCapitals,
  hasWholeNames,
  parseGrid,
  parseTable,
  pickSheet,
  planImport,
  planUpdates,
  spellCapitals,
  splitGroupTitle,
  splitWholeNames,
  type ExistingCategory,
  type ExistingDancer,
  type ExistingGroup,
  type ImportedDancer,
} from '@/lib/admin/importDancers'

// --- helpers

/** Apply planned updates (relative paths) to a plain data tree, as RTDB would. */
function apply(tree: Record<string, unknown>, updates: Record<string, unknown>) {
  const out = structuredClone(tree)
  for (const [path, value] of Object.entries(updates)) {
    const keys = path.split('/')
    let node = out as Record<string, unknown>
    for (const k of keys.slice(0, -1)) {
      if (!node[k] || typeof node[k] !== 'object') node[k] = {}
      node = node[k] as Record<string, unknown>
    }
    const last = keys[keys.length - 1]
    if (value === null || value === undefined) delete node[last]
    else node[last] = structuredClone(value)
  }
  return out
}

interface Tree {
  categories?: Record<string, { name?: string; _order?: number }>
  groups?: Record<string, { name?: string | null; categoryId?: string | null; _order?: number; teams?: boolean }>
  dancers?: Record<string, { number?: string | number; firstName?: string | null; lastName?: string | null; location?: string | null; groupId?: string | null; categoryId?: string | null; team?: boolean; title?: string; studio?: string; members?: Record<string, { firstName?: string; lastName?: string; _order?: number }> }>
}

/** The "existing" shape ImportDancers.vue builds from the live data. */
function existingFrom(tree: Tree) {
  const categories: ExistingCategory[] = Object.entries(tree.categories ?? {}).map(([id, c]) => ({ id, name: c.name }))
  const groups: ExistingGroup[] = Object.entries(tree.groups ?? {}).map(([id, g]) => ({ id, name: g.name ?? undefined, categoryId: g.categoryId ?? undefined, teams: g.teams }))
  const dancers: ExistingDancer[] = Object.entries(tree.dancers ?? {}).map(([id, d]) => ({
    id,
    num: String(d.number ?? '').trim(),
    firstName: d.firstName ?? undefined,
    lastName: d.lastName ?? undefined,
    location: d.location ?? undefined,
    groupId: d.groupId ?? undefined,
    label: `${d.firstName ?? ''} ${d.lastName ?? ''}`.trim(),
    team: d.team,
    title: d.title,
    studio: d.studio,
    members: d.members,
  }))
  return { categories, groups, dancers }
}

function keys(prefix = 'k') {
  let n = 0
  return () => `${prefix}${String(++n).padStart(3, '0')}`
}

/** Plan and apply a whole import, the way ImportDancers.vue does. */
function importInto(tree: Tree, rows: ImportedDancer[], removeMissing = false, newKey = keys()) {
  const existing = existingFrom(tree)
  const plan = planImport(rows, existing)
  const nextOrder = (items: Record<string, { _order?: number }> = {}) =>
    Object.values(items).reduce((max, i) => Math.max(max, typeof i._order === 'number' ? i._order : -1), -1) + 1
  const updates = planUpdates(plan, existing, newKey, {
    removeMissing,
    nextGroupOrder: nextOrder(tree.groups),
    nextCategoryOrder: nextOrder(tree.categories),
  })
  return { plan, updates, tree: apply(tree as Record<string, unknown>, updates) as Tree }
}

const dancersOf = (tree: Tree) =>
  Object.values(tree.dancers ?? {}).map((d) => {
    const g = tree.groups?.[d.groupId ?? '']
    const c = tree.categories?.[g?.categoryId ?? '']
    return `${d.number} ${d.firstName ?? ''} ${d.lastName ?? ''} [${`${c?.name ?? ''} ${g?.name ?? ''}`.trim()}] ${d.location ?? ''}`.trim()
  }).sort()

// --- reading cells

describe('gridFromText', () => {
  it('reads CSV with quotes, embedded commas, doubled quotes and newlines', () => {
    const grid = gridFromText('Number,Name,Location\r\n101,"Reid, Ava","Calgary, AB"\r\n102,"Mia ""Mo"" Lee","Line\nTwo"\r\n')
    expect(grid).toEqual([
      ['Number', 'Name', 'Location'],
      ['101', 'Reid, Ava', 'Calgary, AB'],
      ['102', 'Mia "Mo" Lee', 'Line Two'],
    ])
  })

  it('reads tab-separated cells pasted from a spreadsheet', () => {
    expect(gridFromText('101\tAva\tReid\n102\tMia\tLee')).toEqual([
      ['101', 'Ava', 'Reid'],
      ['102', 'Mia', 'Lee'],
    ])
  })

  it('reads semicolon-separated CSV (Excel in French and other locales)', () => {
    expect(gridFromText('Number;First name;Last name\n101;Ava;Reid')).toEqual([
      ['Number', 'First name', 'Last name'],
      ['101', 'Ava', 'Reid'],
    ])
  })

  it('tidies whitespace, including non-breaking spaces', () => {
    expect(gridFromText('  101 , Ava  , Mac  Donald ')).toEqual([['101', 'Ava', 'Mac Donald']])
  })
})

describe('gridFromSheet', () => {
  it('turns cell values (numbers, dates, nulls) into tidy strings', () => {
    expect(gridFromSheet([[101, ' Ava ', null, true, new Date(Date.UTC(2026, 6, 4))]])).toEqual([['101', 'Ava', '', 'true', '2026-07-04']])
  })
})

describe('splitGroupTitle', () => {
  it.each([
    ['Premier 16 & Under 18 Years', 'Premier', '16 & Under 18 Years'],
    ['Primary', 'Primary', ''],
    ['12 & Over', '', '12 & Over'],
    ['Restricted Premier 18 Years & Over', 'Restricted Premier', '18 Years & Over'],
    ['  Beginner   7  Years ', 'Beginner', '7 Years'],
    ['Beginner / 8 yrs and younger', 'Beginner', '8 yrs and younger'],
    ['Premier - 14-16 yrs', 'Premier', '14-16 yrs'],
    ['Novice: 10 & Over', 'Novice', '10 & Over'],
  ])('%s', (title, category, group) => {
    expect(splitGroupTitle(title)).toEqual({ category, group })
  })
})

// --- layouts

const PROGRAM = [
  ['Category / Age Group', '', '', ''],
  ['Primary', '', '', ''],
  ['101', 'Isla', 'MacDonald', 'Calgary, AB'],
  ['102', 'Ava', 'O’Neill', 'Edmonton, AB'],
  ['', '', '', ''],
  ['Beginner 7 & Under 9 Years', '', '', ''],
  ['Dancer Number', 'First Name', 'Last Name', 'Location'],
  ['201', 'Mia', 'Reid', 'Ottawa, ON'],
  ['202A', 'Seán', 'Ó Briain', ''],
]

describe('parseGrid: program layout', () => {
  it('reads headings and the dancers under them', () => {
    const r = parseGrid(PROGRAM)!
    expect(r.layout).toBe('program')
    expect(r.dancers.map((d) => [d.row, d.number, d.firstName, d.lastName, d.location, d.category, d.group])).toEqual([
      [3, '101', 'Isla', 'MacDonald', 'Calgary, AB', 'Primary', ''],
      [4, '102', 'Ava', 'O’Neill', 'Edmonton, AB', 'Primary', ''],
      [8, '201', 'Mia', 'Reid', 'Ottawa, ON', 'Beginner', '7 & Under 9 Years'],
      [9, '202A', 'Seán', 'Ó Briain', '', 'Beginner', '7 & Under 9 Years'],
    ])
  })

  it('reads three-column programs (number, full name, location)', () => {
    const r = parseGrid([
      ['Novice 10 & Under 12 Years'],
      ['501', 'Kirsty Mackenzie', 'Calgary, AB'],
      ['502', 'Mary Ann Smith', 'Edmonton'],
      ['503', 'Eilidh Campbell', ''],
    ])!
    expect(r.dancers.map((d) => [d.number, d.firstName, d.lastName, d.location])).toEqual([
      ['501', 'Kirsty', 'Mackenzie', 'Calgary, AB'],
      ['502', 'Mary', 'Ann Smith', 'Edmonton'],
      ['503', 'Eilidh', 'Campbell', ''],
    ])
  })

  it('reads "Last, First" full names', () => {
    const r = parseGrid([
      ['Novice 10 & Under 12 Years'],
      ['501', 'Mackenzie, Kirsty', 'Calgary, AB'],
      ['502', 'Smith, Mary Ann', 'Edmonton'],
    ])!
    expect(r.dancers.map((d) => [d.firstName, d.lastName])).toEqual([
      ['Kirsty', 'Mackenzie'],
      ['Mary Ann', 'Smith'],
    ])
  })

  it('keeps a dancer whose number is missing, so the plan can flag them', () => {
    const r = parseGrid([['Primary'], ['', 'Name', 'Location'], ['101', 'Isla', 'MacDonald'], ['', 'Ava', 'Reid']])!
    const plan = planImport(r.dancers, { categories: [], groups: [], dancers: [] })
    expect(plan.dancers.map((d) => [d.source.firstName, d.status, d.errors])).toEqual([
      ['Isla', 'new', []],
      ['Ava', 'error', ['No number']],
    ])
  })
})

describe('parseGrid: age group headings with dances beside them', () => {
  // The numbers past the location are each dance's running order.
  const grid = [
    ['Event #1 Championship 7 & Under 10 Years', '', '', '', '', 'Fling', 'Sword'],
    ['101', 'Isla', 'MacDonald', 'Calgary, AB', '', '102', '101'],
    ['102', 'Ava', 'Reid', 'Banff, AB', '', '101', '102'],
    ['', '', '', '', '', '', ''],
    ['Premiership 11 Years', '', '', '', 'Lilt (4)', 'Hornpipe (4)'],
    ['201', 'Mia', 'Lee', 'Ottawa, ON', '201', '201'],
  ]

  it('reads the dancers and age groups, and leaves the running orders', () => {
    const r = parseGrid(grid)!
    expect(r.layout).toBe('program')
    expect(r.dancers.map((d) => `${d.number} ${d.firstName} ${d.lastName} [${d.category}|${d.group}] ${d.location}`)).toEqual([
      '101 Isla MacDonald [Event #1 Championship|7 & Under 10 Years] Calgary, AB',
      '102 Ava Reid [Event #1 Championship|7 & Under 10 Years] Banff, AB',
      '201 Mia Lee [Premiership|11 Years] Ottawa, ON',
    ])
    expect(r.dancers.every((d) => !d.studio && !d.title && !d.members)).toBe(true)
  })

  it('never takes a row of totals, or one with names beside it, for a heading', () => {
    const r = parseGrid([...grid.slice(0, 2), ['Total', '', '', '', '', '1', '1'], ['Judge', 'Ann', 'Kerr', '', 'x'], grid[2]])!
    expect(r.dancers.map((d) => d.category)).toEqual(['Event #1 Championship', 'Event #1 Championship'])
  })
})

describe('parseGrid: no headings at all', () => {
  const list = [
    ['101', 'Isla', 'MacDonald', 'P10', '9 & Under 11 Years'],
    ['102', 'Ava', 'Reid', 'P09', '9 & Under 11 Years'],
    ['', '', '', '', ''],
    ['201', 'Mia', 'Lee', 'P12', '11 & Under 13 Years'],
  ]

  it('reads numbers and names, and leaves the age groups to be chosen', () => {
    const r = parseGrid(list)!
    expect(r.layout).toBe('table')
    expect(r.columns).toMatchObject({ number: 0, firstName: 1, lastName: 2, location: -1, group: -1, category: -1 })
    expect(r.dancers.map((d) => `${d.row}: ${d.number} ${d.firstName} ${d.lastName} [${d.category}|${d.group}]`)).toEqual(['1: 101 Isla MacDonald [|]', '2: 102 Ava Reid [|]', '4: 201 Mia Lee [|]'])
    // So nothing would be imported yet.
    expect(planImport(r.dancers, existingFrom({})).counts).toMatchObject({ new: 0, error: 3 })
    const chosen = parseGrid(list, { ...r.columns!, group: 4 })!
    expect(chosen.dancers.map((d) => d.group)).toEqual(['9 & Under 11 Years', '9 & Under 11 Years', '11 & Under 13 Years'])
    expect(planImport(chosen.dancers, existingFrom({})).counts).toMatchObject({ new: 3, error: 0 })
  })

  it('leaves the names to be chosen too when they aren’t a first and a last name', () => {
    expect(parseGrid([['101', 'Isla MacDonald', 'Novice'], ['102', 'Ava Reid', 'Novice']])!.columns).toMatchObject({ number: 0, firstName: -1, lastName: -1, fullName: -1 })
    expect(parseGrid([['101', 'Isla', '9'], ['102', 'Ava', '10']])!.columns).toMatchObject({ firstName: -1, lastName: -1 })
  })

  it('names the columns by headings it doesn’t know', () => {
    const r = parseGrid([['Spring Fling'], ['Reg', 'Dancer’s first', 'Dancer’s last', 'Entered in'], ...list.slice(0, 1)])
    expect(r?.dancers).toHaveLength(1)
    const headed = parseGrid([['Reg', 'Dancer’s first', 'Dancer’s last', 'Entered in'], ...list])!
    expect(headed.headers).toEqual(['Reg', 'Dancer’s first', 'Dancer’s last', 'Entered in'])
    expect(headed.dancers).toHaveLength(3)
  })
})

describe('hasWholeNames + splitWholeNames', () => {
  // Number, full name, an empty column, location: read as a program with no last names.
  const program = () =>
    parseGrid([
      ['Novice 10 & Under 12 Years'],
      ['501', 'Kirsty Mackenzie', '', 'Calgary, AB'],
      ['502', 'Smith, Mary Ann', '', 'Edmonton'],
      ['503', 'Eilidh Campbell', '', ''],
      ['504', 'Lily Siecker & Grace Thompson', '', ''],
      ['505', 'Cher', '', ''],
    ])!

  it('spots whole names read into First name and splits them, leaving pairs', () => {
    const { dancers } = program()
    expect(hasWholeNames(dancers)).toBe(true)
    expect(splitWholeNames(dancers).map((d) => [d.firstName, d.lastName, d.location])).toEqual([
      ['Kirsty', 'Mackenzie', 'Calgary, AB'],
      ['Mary Ann', 'Smith', 'Edmonton'],
      ['Eilidh', 'Campbell', ''],
      ['Lily Siecker & Grace Thompson', '', ''],
      ['Cher', '', ''],
    ])
  })

  it('leaves a list with last names, whatever its double first names', () => {
    const r = parseGrid([['Primary'], ['101', 'Mary Jane', ''], ['102', 'Anna Rose', ''], ['103', 'Ella Grace', ''], ['104', 'Isla', 'Ross']])!
    expect(hasWholeNames(r.dancers)).toBe(false)
  })
})

describe('hasCapitals + spellCapitals', () => {
  // As ECHDA's lists come.
  const program = () =>
    parseGrid([
      ['PREMIER 12 & UNDER 14 YEARS'],
      ['301', 'MIA', 'LEE', 'CALGARY, AB'],
      ['302', 'KYLEIGH-ANN', 'MCGILL', 'VIC'],
      ['303', 'MACKENZIE', "O'HARE", ''],
    ])!
  const none = { names: [], locations: [], groups: [] }

  it('spots names in capitals and writes everything as it’s spelled', () => {
    const { dancers } = program()
    expect(hasCapitals(dancers)).toBe(true)
    expect(spellCapitals(dancers, none).map((d) => [d.firstName, d.lastName, d.location, d.category, d.group])).toEqual([
      ['Mia', 'Lee', 'Calgary, AB', 'Premier', '12 & Under 14 Years'],
      ['Kyleigh-Ann', 'McGill', 'VIC', 'Premier', '12 & Under 14 Years'],
      ['Mackenzie', "O'Hare", '', 'Premier', '12 & Under 14 Years'],
    ])
  })

  it('spells as the competition already has it, so a name fixed by hand stays fixed', () => {
    const [, , third] = spellCapitals(program().dancers, { names: ['MacKenzie'], locations: [], groups: ['Premier'] })
    expect(third.firstName).toBe('MacKenzie')
  })

  it('leaves a list typed as it’s spelled alone', () => {
    const r = parseGrid([['Primary'], ['101', 'Mia', 'Lee', 'Calgary, AB'], ['102', 'AJ', 'Ross', 'SCO']])!
    expect(hasCapitals(r.dancers)).toBe(false)
    expect(spellCapitals(r.dancers, none)).toEqual(r.dancers)
  })
})

describe('parseGrid: table layout', () => {
  const TABLE = [
    ['Number', 'First name', 'Last name', 'Location', 'Age group'],
    ['101', 'Isla', 'MacDonald', 'Calgary, AB', 'Primary'],
    ['', '', '', '', ''],
    ['301', 'Ava', 'Reid', 'Edmonton', 'Premier 12 & Under 14'],
  ]

  it('finds the columns from the headings', () => {
    const r = parseGrid(TABLE)!
    expect(r.layout).toBe('table')
    expect(r.columns).toMatchObject({ number: 0, firstName: 1, lastName: 2, location: 3, group: 4, category: -1 })
    expect(r.dancers.map((d) => [d.row, d.number, d.firstName, d.category, d.group])).toEqual([
      [2, '101', 'Isla', 'Primary', ''],
      [4, '301', 'Ava', 'Premier', '12 & Under 14'],
    ])
  })

  it('is still a table when a title sits above the headings', () => {
    const r = parseGrid([['Calgary Highland Games 2026', '', '', '', ''], ['', '', '', '', ''], ...TABLE])!
    expect(r.layout).toBe('table')
    expect(r.dancers.map((d) => [d.row, d.number, d.firstName, d.lastName, d.location, d.category, d.group])).toEqual([
      [4, '101', 'Isla', 'MacDonald', 'Calgary, AB', 'Primary', ''],
      [6, '301', 'Ava', 'Reid', 'Edmonton', 'Premier', '12 & Under 14'],
    ])
  })

  it('uses separate category and age group columns', () => {
    const r = parseGrid([
      ['#', 'Surname', 'Given name', 'Category', 'Age'],
      ['7', 'Reid', 'Ava', 'Premier', '12 & Under 14 Years'],
    ])!
    expect(r.dancers[0]).toMatchObject({ number: '7', firstName: 'Ava', lastName: 'Reid', category: 'Premier', group: '12 & Under 14 Years' })
  })

  it('splits a single name column', () => {
    const r = parseGrid([
      ['Dancer #', 'Name', 'Competition'],
      ['7', 'Ava Reid', 'Premier 12 & Under 14'],
    ])!
    expect(r.dancers[0]).toMatchObject({ firstName: 'Ava', lastName: 'Reid' })
  })

  it('skips the headings when repeated down the sheet', () => {
    const r = parseGrid([...TABLE, TABLE[0], ['302', 'Mia', 'Lee', '', 'Premier 12 & Under 14']])!
    expect(r.dancers.map((d) => d.number)).toEqual(['101', '301', '302'])
  })

  it('lets columns be chosen by hand', () => {
    const grid = [
      ['Bib', 'Who', 'Where', 'Class'],
      ['5', 'Ava Reid', 'Calgary', 'Premier 12 & Under 14'],
    ]
    const columns = { ...guessColumns(grid[0]), fullName: 1, location: 2 }
    expect(parseTable(grid, 0, columns)[0]).toMatchObject({ number: '5', firstName: 'Ava', lastName: 'Reid', location: 'Calgary', category: 'Premier' })
  })

  it('returns null when nothing looks like a list', () => {
    expect(parseGrid([['hello'], ['world']])).toBeNull()
    expect(parseGrid([])).toBeNull()
  })
})

describe('pickSheet', () => {
  it('prefers a sheet with dancers over one only named like an entry list', () => {
    const notes = { sheet: 'Notes', grid: [['Read me']] }
    const list = { sheet: 'Sheet2', grid: PROGRAM }
    expect(pickSheet([notes, list])).toBe(1)
    expect(pickSheet([notes, { sheet: 'Entries', grid: [] }, list])).toBe(2)
    expect(pickSheet([notes])).toBe(0)
  })

  it('goes by the name only between sheets that read as well', () => {
    const table = [['Number', 'First name', 'Last name', 'Category'], ['101', 'Isla', 'MacDonald', 'Primary']]
    const empty = { sheet: 'Saturday Program', grid: [['Dance', 'Platform A']] }
    const delimited = { sheet: 'Delimited File', grid: table }
    const program = { sheet: 'Program', grid: PROGRAM }
    expect(pickSheet([empty, delimited])).toBe(1)
    // The same dancers twice: the program still wins.
    expect(pickSheet([delimited, program])).toBe(1)
    // One with age groups over a bigger one without.
    const noGroups = { sheet: 'Full List for Program', grid: [['Number', 'First name', 'Last name'], ['101', 'Isla', 'MacDonald'], ['102', 'Ava', 'Reid']] }
    expect(pickSheet([noGroups, delimited])).toBe(1)
  })
})

// --- planning against what's there

const row = (number: string, firstName: string, lastName: string, category: string, group: string, location = ''): ImportedDancer => ({
  row: 0,
  number,
  firstName,
  lastName,
  location,
  category,
  group,
})

describe('planImport + planUpdates', () => {
  const FILE = [
    row('101', 'Isla', 'MacDonald', 'Primary', '', 'Calgary, AB'),
    row('102', 'Ava', 'O’Neill', 'Primary', '', 'Edmonton, AB'),
    row('201', 'Mia', 'Reid', 'Beginner', '7 & Under 9 Years', 'Ottawa, ON'),
    // The same dancer in their age group and a championship.
    row('301', 'Freya', 'Ross', 'Premier', '12 & Under 14 Years', 'Vancouver, BC'),
    row('301', 'Freya', 'Ross', 'Premier', 'Championship 12 & Over', 'Vancouver, BC'),
    // The same number in two age groups, for different dancers.
    row('401', 'Seán', 'Ó Briain', 'Novice', '10 Years', 'Glasgow'),
    row('401', 'Ruby', 'Sinclair', 'Intermediate', '10 Years', ''),
  ]

  it('creates categories, age groups and dancers into an empty competition', () => {
    const { plan, tree } = importInto({}, FILE)
    expect(plan.counts).toEqual({ new: 7, changed: 0, same: 0, error: 0 })
    expect(plan.newCategories).toEqual(['Primary', 'Beginner', 'Premier', 'Novice', 'Intermediate'])
    expect(plan.newGroups.map((g) => `${g.category} ${g.group}`.trim())).toEqual([
      'Primary',
      'Beginner 7 & Under 9 Years',
      'Premier 12 & Under 14 Years',
      'Premier Championship 12 & Over',
      'Novice 10 Years',
      'Intermediate 10 Years',
    ])
    expect(dancersOf(tree)).toEqual([
      '101 Isla MacDonald [Primary] Calgary, AB',
      '102 Ava O’Neill [Primary] Edmonton, AB',
      '201 Mia Reid [Beginner 7 & Under 9 Years] Ottawa, ON',
      '301 Freya Ross [Premier 12 & Under 14 Years] Vancouver, BC',
      '301 Freya Ross [Premier Championship 12 & Over] Vancouver, BC',
      '401 Ruby Sinclair [Intermediate 10 Years]',
      '401 Seán Ó Briain [Novice 10 Years] Glasgow',
    ])
    // Categories and groups are ordered after what's there, in file order.
    expect(Object.values(tree.categories!).map((c) => [c.name, c._order])).toEqual([
      ['Primary', 0],
      ['Beginner', 1],
      ['Premier', 2],
      ['Novice', 3],
      ['Intermediate', 4],
    ])
    // Dancers carry their category, like the old admin wrote.
    for (const d of Object.values(tree.dancers!)) expect(d.categoryId).toBe(tree.groups![d.groupId!].categoryId)
  })

  it('changes nothing when the same file is imported again', () => {
    const first = importInto({}, FILE).tree
    const again = importInto(first, FILE)
    expect(again.plan.counts).toEqual({ new: 0, changed: 0, same: 7, error: 0 })
    expect(again.plan.newCategories).toEqual([])
    expect(again.plan.newGroups).toEqual([])
    expect(again.plan.missing).toEqual([])
    expect(again.updates).toEqual({})
  })

  it('matches names and age groups regardless of spacing, case and "&" spacing', () => {
    const first = importInto({}, FILE).tree
    const again = importInto(first, [
      row('201', ' Mia ', 'Reid', 'BEGINNER', '7&under  9 years', 'Ottawa,  ON'),
    ])
    expect(again.plan.dancers[0].status).toBe('same')
    expect(again.plan.newGroups).toEqual([])
  })

  it('treats a capitalisation fix as a change', () => {
    const first = importInto({}, [row('201', 'mia', 'REID', 'Beginner', '7 & Under 9 Years')]).tree
    const again = importInto(first, [row('201', 'Mia', 'Reid', 'Beginner', '7 & Under 9 Years')])
    expect(again.plan.dancers[0].status).toBe('changed')
    expect(dancersOf(again.tree)).toEqual(['201 Mia Reid [Beginner 7 & Under 9 Years]'])
  })

  it('shows changed, new and missing dancers', () => {
    const first = importInto({}, FILE).tree
    const second = importInto(first, [
      row('101', 'Isla', 'Macdonald-Smith', 'Primary', '', 'Calgary, AB'), // changed name
      row('102', 'Ava', 'O’Neill', 'Beginner', '7 & Under 9 Years', 'Edmonton, AB'), // another age group: a new entry
      row('201', 'Mia', 'Reid', 'Beginner', '7 & Under 9 Years', 'Ottawa, ON'), // same
      row('202', 'Lucy', 'Kerr', 'Beginner', '7 & Under 9 Years', 'Halifax, NS'), // new
    ])
    const byNum = Object.fromEntries(second.plan.dancers.map((d) => [d.source.number, d]))
    expect(byNum['101'].status).toBe('changed')
    expect(byNum['101'].changes).toEqual({ 'Last name': ['MacDonald', 'Macdonald-Smith'] })
    expect(byNum['102'].status).toBe('new')
    expect(byNum['201'].status).toBe('same')
    expect(byNum['202'].status).toBe('new')
    expect(second.plan.missing.map((d) => `${d.num} ${d.label}`).sort()).toEqual([
      '102 Ava O’Neill',
      '301 Freya Ross',
      '301 Freya Ross',
      '401 Ruby Sinclair',
      '401 Seán Ó Briain',
    ])
    // Missing dancers stay unless asked.
    expect(Object.keys(second.tree.dancers!)).toHaveLength(9)
    expect(dancersOf(second.tree)).toContain('102 Ava O’Neill [Primary] Edmonton, AB')
    expect(dancersOf(second.tree)).toContain('102 Ava O’Neill [Beginner 7 & Under 9 Years] Edmonton, AB')

    const removing = importInto(first, second.plan.dancers.map((d) => d.source), true, keys('b'))
    expect(Object.keys(removing.tree.dancers!)).toHaveLength(4)
  })

  it('never counts dancers on the file’s other sheets as missing, and says when whole age groups are', () => {
    const saturday = [row('101', 'Isla', 'MacDonald', 'Championship', '7 & Under 10'), row('102', 'Ava', 'Reid', 'Championship', '7 & Under 10')]
    const sunday = [row('201', 'Mia', 'Lee', 'Novice', '')]
    const { tree } = importInto({}, [...saturday, ...sunday, row('202', 'Lucy', 'Kerr', 'Novice', '')])
    const missing = (other: ImportedDancer[]) => {
      const plan = planImport(sunday, existingFrom(tree), other)
      return [plan.missing.map((d) => d.num), plan.missingGroups]
    }
    // A file for each day: Saturday's whole age group is missing.
    expect(missing([])).toEqual([['202', '101', '102'].sort(), 2])
    // Both days in one file: only the dancer who's gone.
    expect(missing(saturday)).toEqual([['202'], 0])
    expect(missing(saturday.slice(0, 1))).toEqual([['102', '202'], 0])
  })

  it('leaves fields the file doesn’t have alone', () => {
    const first = importInto({}, FILE).tree
    // A later list without locations, and one name fixed.
    const again = importInto(first, [
      row('101', 'Isla', 'MacDonald', 'Primary', ''),
      row('201', 'Mia', 'Reed', 'Beginner', '7 & Under 9 Years'),
    ])
    expect(again.plan.counts).toMatchObject({ same: 1, changed: 1 })
    expect(again.plan.dancers[1].changes).toEqual({ 'Last name': ['Reid', 'Reed'] })
    expect(dancersOf(again.tree)).toContain('101 Isla MacDonald [Primary] Calgary, AB')
    expect(dancersOf(again.tree)).toContain('201 Mia Reed [Beginner 7 & Under 9 Years] Ottawa, ON')
  })

  it('flags rows it can’t import and skips them', () => {
    const { plan, tree } = importInto({}, [
      row('', 'No', 'Number', 'Primary', ''),
      row('5', '', '', 'Primary', ''),
      row('6', 'No', 'Group', '', ''),
      row('8', 'Fine', 'Dancer', 'Primary', ''),
      row('#9', 'Odd', 'Number', 'Primary', ''),
    ])
    expect(plan.dancers.map((d) => [d.source.number, d.status, d.errors])).toEqual([
      ['', 'error', ['No number']],
      ['5', 'error', ['No name']],
      ['6', 'error', ['No age group']],
      ['8', 'new', []],
      ['#9', 'error', ['Number “#9” should be digits, like 101']],
    ])
    expect(dancersOf(tree)).toEqual(['8 Fine Dancer [Primary]'])
  })

  it('never lists a dancer with an unimportable row as missing', () => {
    const first = importInto({}, [row('7', 'Ava', 'Reid', 'Primary', '')]).tree
    const again = importInto(first, [row('7', '', '', 'Primary', '')])
    expect(again.plan.dancers[0].status).toBe('error')
    expect(again.plan.missing).toEqual([])
  })

  it('matches legacy records: numbers stored as numbers, odd spacing, no category', () => {
    const legacy: Tree = {
      categories: { c1: { name: 'Novice  Highland' } },
      groups: { g1: { name: '10&under 12', categoryId: 'c1' }, g2: { name: 'Adult' } },
      dancers: {
        d1: { number: 12, firstName: 'Ava', lastName: 'Reid', groupId: 'g1' },
        d2: { number: ' 13 ', firstName: 'Mia', lastName: 'Lee', groupId: 'g2' },
      },
    }
    const again = importInto(legacy, [row('12', 'Ava', 'Reid', 'Novice Highland', '10 & Under 12'), row('13', 'Mia', 'Lee', '', 'Adult')])
    expect(again.plan.dancers.map((d) => d.status)).toEqual(['same', 'same'])
    expect(again.plan.newGroups).toEqual([])
    expect(again.updates).toEqual({})
  })

  it('adds the same dancers in other age groups as more entries', () => {
    const first = importInto({}, [row('301', 'Freya', 'Ross', 'Premier', '12 & Under 14 Years'), row('302', 'Isla', 'Kerr', 'Premier', '16 & Over')]).tree
    // The same dancers in two new groups (e.g. Dancer of the Day): extra entries.
    const again = importInto(first, [row('301', 'Freya', 'Ross', 'Junior', 'Dancer of the Day'), row('302', 'Isla', 'Kerr', 'Senior', 'Dancer of the Day')], false, keys('b'))
    expect(again.plan.dancers.map((d) => d.status)).toEqual(['new', 'new'])
    expect(dancersOf(again.tree)).toEqual([
      '301 Freya Ross [Junior Dancer of the Day]',
      '301 Freya Ross [Premier 12 & Under 14 Years]',
      '302 Isla Kerr [Premier 16 & Over]',
      '302 Isla Kerr [Senior Dancer of the Day]',
    ])
  })

  it('handles a big list quickly', () => {
    const big = Array.from({ length: 1500 }, (_, i) => row(String(100 + i), `First${i}`, `Last${i}`, `Cat${i % 5}`, `${i % 9} Years`))
    const t0 = performance.now()
    const first = importInto({}, big).tree
    const again = importInto(first, big)
    expect(again.plan.counts.same).toBe(1500)
    expect(performance.now() - t0).toBeLessThan(5000)
  })
})

// --- real files (the same ones the e2e tests upload)

describe('real entry lists', () => {
  // Vitest runs from web/.
  const fixture = (name: string) => `${process.cwd()}/e2e/fixtures/${name}`
  const readXlsx = async (name: string) => {
    const { default: read } = await import('read-excel-file/node')
    return (await read(fixture(name))).map((s) => ({ sheet: s.sheet, grid: gridFromSheet(s.data as unknown[][]) }))
  }
  const readCsv = async (name: string) => {
    const { readFileSync } = await import('node:fs')
    return gridFromText(decodeText(readFileSync(fixture(name))))
  }

  it('reads program.xlsx: picks the program sheet, merged headings, numbers as numbers or text', async () => {
    const sheets = await readXlsx('program.xlsx')
    const i = pickSheet(sheets)
    expect(sheets[i].sheet).toBe('Program')
    const parsed = parseGrid(sheets[i].grid)!
    expect(parsed.layout).toBe('program')
    expect(parsed.dancers.map((d) => `${d.row}: ${d.number} ${d.firstName} ${d.lastName} [${d.category}|${d.group}] ${d.location}`.trim())).toEqual([
      '5: 101 Isla MacDonald [Primary|] Calgary, AB',
      '6: 102 Ava O’Neill [Primary|] Edmonton, AB',
      '7: 103 Seán Ó Briain [Primary|] Glasgow',
      '11: 201 Mia Reid [Beginner|7 & Under 9 Years] Ottawa, ON',
      '12: 202 Ella Grant [Beginner|7 & Under 9 Years]',
      '13: 203A Lucy Kerr [Beginner|7 & Under 9 Years] Halifax, NS',
      '16: 301 Freya Ross [Premier|12 & Under 14 Years] Vancouver, BC',
      '17: 302 Hannah Murray [Premier|12 & Under 14 Years] Calgary, AB',
      // Split at the first digit, as the old admin did (legacy groups match).
      '19: 301 Freya Ross [Premier Championship|12 & Over] Vancouver, BC',
      '20: 401 Ruby Sinclair [Premier Championship|12 & Over] Calgary, AB',
    ])
  })

  it('reads days.xlsx: a sheet for each day, dances beside the headings, the empty sheet passed over', async () => {
    const sheets = await readXlsx('days.xlsx')
    expect(sheets[pickSheet(sheets)].sheet).toBe('Saturday')
    const [saturday, sunday] = ['Saturday', 'Sunday'].map((name) => parseGrid(sheets.find((s) => s.sheet === name)!.grid)!.dancers)
    expect(saturday.map((d) => `${d.number} [${d.category}|${d.group}]`)).toEqual(['101 [Championship|7 & Under 10 Years]', '102 [Championship|7 & Under 10 Years]', '201 [Championship|10 & Under 12 Years]'])
    const { tree } = importInto({}, saturday)
    expect(planImport(sunday, existingFrom(tree), saturday).missing).toEqual([])
    expect(planImport(sunday, existingFrom(tree)).missingGroups).toBe(3)
  })

  it('reads a Windows-1252 CSV and plans the update against the first import', async () => {
    const first = importInto({}, parseGrid((await readXlsx('program.xlsx'))[1].grid)!.dancers).tree
    const grid = await readCsv('program-updated.csv')
    expect(grid[2]).toEqual(['102', 'Ava', 'O’Neill', 'Edmonton, AB'])
    const { plan, tree } = importInto(first, parseGrid(grid)!.dancers, true)
    const summary = plan.dancers.map((d) => `${d.source.number} ${d.status}${Object.keys(d.changes).length ? ` (${Object.keys(d.changes).join(', ')})` : ''}`)
    expect(summary).toEqual([
      '101 changed (Last name)',
      '102 same',
      '103 same',
      '201 same',
      '203A same',
      '204 new',
      '301 same',
      '302 new',
      '301 same',
      '401 same',
    ])
    expect(plan.newGroups.map((g) => `${g.category} ${g.group}`)).toEqual(['Premier 14 & Under 16 Years'])
    expect(plan.missing.map((d) => `${d.num} ${d.label}`)).toEqual(['202 Ella Grant', '302 Hannah Murray'])
    expect(dancersOf(tree)).toContain('302 Hannah Murray [Premier 14 & Under 16 Years] Calgary, AB')
    expect(dancersOf(tree)).not.toContain('302 Hannah Murray [Premier 12 & Under 14 Years] Calgary, AB')
    expect(dancersOf(tree)).not.toContain('202 Ella Grant [Beginner 7 & Under 9 Years]')
    // And once more: nothing left to do.
    expect(importInto(tree, parseGrid(grid)!.dancers).updates).toEqual({})
  })

  it('reads table.xlsx under its title, once the number column is chosen', async () => {
    const [{ grid }] = await readXlsx('table.xlsx')
    const parsed = parseGrid(grid)!
    expect(parsed.layout).toBe('table')
    expect(parsed.columns).toMatchObject({ number: -1, firstName: 1, lastName: 2, location: 3, category: 4, group: 5 })
    expect(planImport(parsed.dancers, existingFrom({})).counts.error).toBe(3)
    const rows = parseTable(grid, 2, { ...parsed.columns!, number: 0 })
    expect(rows.map((d) => `${d.number} ${d.firstName} ${d.lastName} [${d.category}|${d.group}] ${d.location}`)).toEqual([
      '11 Eilidh Campbell [Novice|10 & Under 12 Years] Calgary, AB',
      '12 Morag Stewart [Novice|10 & Under 12 Years] Edmonton, AB',
      '21 Kirsty Mackenzie [Intermediate|12 Years & Over] Banff, AB',
    ])
  })
})

describe('decodeText', () => {
  it('reads UTF-8 (with or without a byte order mark) and Windows-1252', () => {
    const utf8 = new TextEncoder().encode('Ó Briain, O’Neill')
    expect(decodeText(utf8)).toBe('Ó Briain, O’Neill')
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe('Ó Briain, O’Neill')
    expect(decodeText(new Uint8Array([0xd3, 0x20, 0x42, 0x72, 0x69, 0x61, 0x69, 0x6e, 0x2c, 0x20, 0x4f, 0x92, 0x4e, 0x65, 0x69, 0x6c, 0x6c]))).toBe('Ó Briain, O’Neill')
  })
})

describe('duets, trios and groups (ADR 0012)', () => {
  // As programs print them: a heading, then each entry.
  const PROGRAM: string[][] = [
    // The template's headings: its fifth column is Studio.
    ['Dancer Number', 'First Name', 'Last Name', 'Location', 'Studio'],
    ['Premier 12 & Under 14 Years', '', '', '', ''],
    ['112', 'Isla', 'Grant', 'Inverness', ''],
    ['118', 'Mairi', 'Shaw', 'Perth', ''],
    ['Choreography Duet', '', '', '', ''],
    ['201', 'Ava Ross &', 'Skye Munro', 'MB', 'Thistle School'],
    ['202', 'Ruby', 'Bain & Lila Shaw', 'ON', ''],
    ['Choreography Group', '', '', '', ''],
    ['301', 'Ella', 'Reid', 'SK', 'House of Glen'],
    ['301', 'Amy', 'Chan', '', ''],
    ['301', 'Lyndsey', 'Chan', '', ''],
  ]
  function importTeams(tree: Tree, grid: string[][] = PROGRAM, columns?: Parameters<typeof parseGrid>[1]) {
    const rows = parseGrid(grid, columns)!.dancers
    const existing = existingFrom(tree)
    const plan = planImport(rows, existing)
    const updates = planUpdates(plan, existing, keys(), { removeMissing: false, nextGroupOrder: 0, nextCategoryOrder: 0 })
    return { plan, tree: apply(tree as Record<string, unknown>, updates) as Tree & { dancers: Record<string, Record<string, unknown>> } }
  }
  const names = (d: Record<string, unknown>) => Object.values(d.members as object).map((m) => `${m.firstName} ${m.lastName}`)

  it('reads names joined by “&” as several dancers, in either name cell', () => {
    const { plan, tree } = importTeams({})
    expect(plan.counts).toEqual({ new: 5, changed: 0, same: 0, error: 0 })
    const entry = (n: string) => Object.values(tree.dancers).find((d) => d.number === n)!
    expect(names(entry('201'))).toEqual(['Ava Ross', 'Skye Munro'])
    expect(entry('201')).toMatchObject({ team: true, location: 'MB', studio: 'Thistle School', firstName: 'Ava Ross & Skye Munro' })
    expect(names(entry('202'))).toEqual(['Ruby Bain', 'Lila Shaw'])
    expect(entry('112')).toMatchObject({ firstName: 'Isla', lastName: 'Grant' })
    expect(entry('112').team).toBeUndefined()
  })

  it('makes rows with the same number in an age group one entry, a dancer on each', () => {
    const { tree, plan } = importTeams({})
    // Counted, so the preview can say so: a number typed twice reads the same way.
    expect(plan.dancers.map((d) => [d.source.number, d.source.sharedRows]).filter(([, n]) => n)).toEqual([['301', 3]])
    const group = Object.values(tree.dancers).find((d) => d.number === '301')!
    expect(names(group)).toEqual(['Ella Reid', 'Amy Chan', 'Lyndsey Chan'])
    expect(group).toMatchObject({ team: true, location: 'SK', studio: 'House of Glen' })
    // Never more rows than entries.
    expect(Object.values(tree.dancers).filter((d) => d.number === '301')).toHaveLength(1)
  })

  it('changes nothing when imported again, and keeps each dancer’s place', () => {
    const first = importTeams({}).tree
    const again = importTeams(first)
    expect(again.plan.counts).toEqual({ new: 0, changed: 0, same: 5, error: 0 })
  })

  it('reads a routine-first program once its columns are chosen', () => {
    const grid = [
      ['Duet Group A', '', '', ''],
      ['152', 'Red and Blue', 'Safiya Mulyukov & Violet Linton', 'Champagne Highland Dancers'],
      ['Solo A', '', '', ''],
      ['101', 'Celtic Spring', 'Sienna Reilly', 'Aspects of Dance'],
    ]
    const columns = { number: 0, title: 1, lastName: 2, studio: 3, firstName: -1, fullName: -1, location: -1, group: -1, category: -1, members: -1 }
    const { tree } = importTeams({}, grid, columns)
    const entry = (n: string) => Object.values(tree.dancers).find((d) => d.number === n)!
    expect(entry('152')).toMatchObject({ team: true, title: 'Red and Blue', studio: 'Champagne Highland Dancers' })
    expect(names(entry('152'))).toEqual(['Safiya Mulyukov', 'Violet Linton'])
    expect(entry('101')).toMatchObject({ firstName: 'Sienna', lastName: 'Reilly', title: 'Celtic Spring', studio: 'Aspects of Dance' })
  })

  it('makes an entry typed as one dancer a duet when the file lists two', () => {
    const tree: Tree = {
      categories: { c: { name: 'Choreography Duet' } },
      groups: { g: { name: '', categoryId: 'c' } },
      dancers: { old: { number: '201', firstName: 'Celtic Sisters', lastName: 'Isla Grant & Mairi Shaw', location: 'Ontario', groupId: 'g', categoryId: 'c' } },
    }
    const grid = [['Number', 'Age group', 'Routine', 'Dancers', 'Studio'], ['201', 'Choreography Duet', 'Celtic Sisters', 'Isla Grant & Mairi Shaw', 'Thistle School']]
    const { plan, tree: after } = importTeams(tree, grid)
    expect(plan.dancers[0].status).toBe('changed')
    expect(after.dancers.old).toMatchObject({ team: true, title: 'Celtic Sisters', studio: 'Thistle School' })
    expect(names(after.dancers.old)).toEqual(['Isla Grant', 'Mairi Shaw'])
  })

  it('takes a routine, its dancers and a studio from their own columns', () => {
    const grid = [
      ['Number', 'Age group', 'Routine', 'Dancers', 'Studio', 'Location'],
      ['201', 'Choreography Duet', 'Celtic Sisters', 'Isla Grant, Mairi Shaw', 'Thistle School', 'ON'],
    ]
    const { plan, tree } = importTeams({}, grid)
    expect(plan.dancers[0].team).toMatchObject({ title: 'Celtic Sisters', studio: 'Thistle School', location: 'ON' })
    expect(names(Object.values(tree.dancers)[0])).toEqual(['Isla Grant', 'Mairi Shaw'])
  })

  it('never reads a program’s other columns as a studio, nor an email or phone under a Studio heading', () => {
    const bare = parseGrid([['Premier 12 & Under 14', '', '', '', ''], ['101', 'Ava', 'Reid', 'Calgary', 'ava.mom@example.com'], ['102', 'Mia', 'Lee', 'Edmonton', 'Thistle School']])!
    expect(bare.dancers.map((d) => d.studio)).toEqual([undefined, undefined])
    const headed = parseGrid([['Dancer Number', 'First Name', 'Last Name', 'Location', 'Studio'], ['Premier 12 & Under 14', '', '', '', ''], ['101', 'Ava', 'Reid', 'Calgary', 'ava.mom@example.com'], ['102', 'Mia', 'Lee', 'Edmonton', '403-555-0101'], ['103', 'Isla', 'Grant', 'Perth', 'Thistle School']])!
    expect(headed.dancers.map((d) => d.studio)).toEqual([undefined, undefined, 'Thistle School'])
  })

  it('round trips Splits headed programs with full names, missing locations and studios', () => {
    const result = parseGrid([
      ['Number', 'Full name', 'Location', 'Studio'], ['Beginner 8 & Under'],
      ['101', 'Isla Grant', '', 'Thistle School'], ['102', 'Mairi Shaw', 'Calgary', 'House of Glen'],
    ])!
    expect(result.layout).toBe('program')
    expect(result.dancers).toMatchObject([
      { number: '101', firstName: 'Isla', lastName: 'Grant', location: '', studio: 'Thistle School', category: 'Beginner', group: '8 & Under' },
      { number: '102', firstName: 'Mairi', lastName: 'Shaw', location: 'Calgary', studio: 'House of Glen' },
    ])
    const separate = parseGrid([
      ['Number', 'First name', 'Last name', 'Location', 'Studio'], ['Beginner 8 & Under'],
      ['101', 'Isla', '', '', 'Thistle School'],
    ])!
    expect(separate.dancers[0]).toMatchObject({ firstName: 'Isla', lastName: '', location: '', studio: 'Thistle School' })
  })

  it('leaves a group’s studio and location alone when the file has none', () => {
    const tree: Tree = {
      categories: { c: { name: 'Choreography Duet' } },
      groups: { g: { name: '', categoryId: 'c', teams: true } },
      dancers: { t: { number: '201', groupId: 'g', categoryId: 'c', team: true, title: 'Celtic Sisters', studio: 'Thistle School', location: 'Calgary', members: { a: { firstName: 'Isla', lastName: 'Grant', _order: 0 }, b: { firstName: 'Mairi', lastName: 'Shaw', _order: 1 } } } },
    }
    const grid = [['Choreography Duet', '', '', ''], ['201', 'Celtic Sisters', 'Isla Grant & Mairi Shaw & Ava Reid', '']]
    const columns = { number: 0, title: 1, lastName: 2, location: 3, firstName: -1, fullName: -1, studio: -1, group: -1, category: -1, members: -1 }
    const { plan, tree: after } = importTeams(tree, grid, columns)
    expect(plan.dancers[0].changes).toEqual({ Dancers: ['Isla Grant, Mairi Shaw', 'Isla Grant, Mairi Shaw, Ava Reid'] })
    expect(after.dancers.t).toMatchObject({ studio: 'Thistle School', location: 'Calgary', lastName: 'Thistle School' })
    expect(Object.keys(after.dancers.t.members as object)).toHaveLength(3)
  })

  it('reads a dancer’s routine and studio columns', () => {
    const grid = [
      ['Number', 'First name', 'Last name', 'Age group', 'Routine', 'Studio'],
      ['101', 'Isla', 'Grant', 'Solo Choreography', 'Celtic Rock', 'Thistle School'],
    ]
    const { tree } = importTeams({}, grid)
    expect(Object.values(tree.dancers)[0]).toMatchObject({ firstName: 'Isla', title: 'Celtic Rock', studio: 'Thistle School' })
  })
})
