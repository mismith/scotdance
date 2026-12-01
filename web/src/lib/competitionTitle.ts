import type { Organisation } from '@/types/organisation'

// A competition's name as written, with its organisation's name marked where
// it already appears ("Kingsville Games and W&DHDA Summer", W&DHDA in another
// colour: components/CompetitionName). Nothing is added: a name without its
// organisation in it stays as it is. On an organisation's own page
// (`within`), its competitions lose it from the front: "June Classic", not
// "CHDA June Classic".

export interface CompetitionTitle {
  /** The name up to the organisation's name, or the whole name when it isn't in it. */
  before: string
  /** The organisation's name as written in the name, or none. */
  org: string | null
  /** Whose it is, for a link to its page. */
  organisationId: string | null
  after: string
}

type Named = { name?: string | null; organisations?: Record<string, boolean> | null }
type Org = Pick<Organisation, 'name' | 'shortName'>

const wordChar = /[\p{L}\p{N}]/u

/** Where `term` first appears in `text` as whole words, ignoring case: "CHDA Winter", not "CHDAs". */
function find(text: string, term: string) {
  const hay = text.toLowerCase()
  const needle = term.toLowerCase()
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    if (!wordChar.test(text.charAt(i - 1)) && !wordChar.test(text.charAt(i + term.length))) return i
  }
  return -1
}

const termsOf = (o: Org) => [o.name, o.shortName].map((s) => s?.trim() ?? '').filter(Boolean)

/** `text` starts with `lead` as whole words. */
const startsWith = (text: string, lead: string) => find(text.slice(0, lead.length + 1), lead) === 0

// The leading organisation off a name, with any joining punctuation or "’s".
const strip = (name: string, lead: string) => name.slice(lead.length).replace(/^['’]s\b/i, '').replace(/^[\s\-–—:·•|,/]+/, '').trim()

export function competitionTitle(
  c: Named,
  organisations: ReadonlyMap<string, Org>,
  { fallback = 'Competition', within }: { fallback?: string; within?: string | null } = {},
): CompetitionTitle {
  const name = c.name?.trim() || fallback
  const plain = (text: string): CompetitionTitle => ({ before: text, org: null, organisationId: null, after: '' })
  if (within) {
    const here = organisations.get(within)
    const lead = here && termsOf(here).sort((a, b) => b.length - a.length).find((s) => startsWith(name, s))
    return plain((lead && strip(name, lead)) || name)
  }
  // The earliest of its organisations' names in it (the longer one at a tie).
  let best: { at: number; term: string; id: string } | null = null
  for (const [id, on] of Object.entries(c.organisations ?? {})) {
    const o = on === true ? organisations.get(id) : undefined
    if (!o) continue
    for (const term of termsOf(o)) {
      const at = find(name, term)
      if (at !== -1 && (!best || at < best.at || (at === best.at && term.length > best.term.length))) best = { at, term, id }
    }
  }
  if (!best) return plain(name)
  return { before: name.slice(0, best.at), org: name.slice(best.at, best.at + best.term.length), organisationId: best.id, after: name.slice(best.at + best.term.length) }
}
