import { describe, expect, it } from 'vitest'
import { competitionTitle } from '../competitionTitle'

const orgs = new Map([
  ['chda', { name: 'Calgary Highland Dancing Association', shortName: 'CHDA' }],
  ['pcs', { name: 'Prairie Championship Series', shortName: 'PCS' }],
  ['wdhda', { name: 'Windsor & District Highland Dance Association', shortName: 'W&DHDA' }],
  ['plain', { name: 'No Short Name Society', shortName: null }],
])
const title = (name: string, ...ids: string[]) => competitionTitle({ name, organisations: Object.fromEntries(ids.map((id) => [id, true])) }, orgs)
const marked = (before: string, org: string, organisationId: string, after: string) => ({ before, org, organisationId, after })
const plain = (before: string) => ({ before, org: null, organisationId: null, after: '' })

describe('competition titles', () => {
  it('mark the organisation where it is in the name', () => {
    expect(title('CHDA Winter Wonderland', 'chda')).toEqual(marked('', 'CHDA', 'chda', ' Winter Wonderland'))
    expect(title('CHDA’s Winter Wonderland', 'chda')).toEqual(marked('', 'CHDA', 'chda', '’s Winter Wonderland'))
    expect(title('Kingsville Highland Games and W&DHDA Summer Competition', 'wdhda')).toEqual(
      marked('Kingsville Highland Games and ', 'W&DHDA', 'wdhda', ' Summer Competition'),
    )
    expect(title('Calgary Highland Dancing Association Winter Wonderland', 'chda')).toEqual(
      marked('', 'Calgary Highland Dancing Association', 'chda', ' Winter Wonderland'),
    )
    expect(title('chda spring fling', 'chda')).toEqual(marked('', 'chda', 'chda', ' spring fling'))
    expect(title('CHDA', 'chda')).toEqual(marked('', 'CHDA', 'chda', ''))
  })

  it('add nothing when it isn’t in the name', () => {
    expect(title('Winter Wonderland', 'chda')).toEqual(plain('Winter Wonderland'))
    expect(title('CHDAs Winter Party', 'chda')).toEqual(plain('CHDAs Winter Party'))
  })

  it('marks the organisation that comes first in the name', () => {
    expect(title('PCS Final at the CHDA Classic', 'chda', 'pcs')).toEqual(marked('', 'PCS', 'pcs', ' Final at the CHDA Classic'))
  })

  it('on an organisation’s own page, drops it from the front', () => {
    const within = (name: string) => competitionTitle({ name, organisations: { chda: true } }, orgs, { within: 'chda' })
    expect(within('CHDA June Classic')).toEqual(plain('June Classic'))
    expect(within('Calgary Highland Dancing Association Spring Fling')).toEqual(plain('Spring Fling'))
    expect(within('Fall Classic')).toEqual(plain('Fall Classic'))
    expect(within('CHDA')).toEqual(plain('CHDA'))
  })

  it('leaves it alone without an organisation', () => {
    expect(title('Spring Fling')).toEqual(plain('Spring Fling'))
    expect(title('Spring Fling', 'plain')).toEqual(plain('Spring Fling'))
    expect(competitionTitle({ name: '  ' }, orgs)).toEqual(plain('Competition'))
  })
})
