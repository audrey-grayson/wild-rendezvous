import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Atlas, buildPlaces, classify, explore, type Flight, type MonthData, networkFor, type Options, reach } from './engine'

const daily = (...flights: Flight[]) => Array(7).fill([100, flights]) as MonthData[string]
const airports: Atlas['airports'] = {
  AAA: [40, -105, 'Alpha', 'AAA'], BBB: [40, -75, 'Beta', 'BBB'],
  HUB: [39, -90, 'Hub', 'HUB'], DDD: [30, -85, 'Delta', 'DEL'], DD2: [30.2, -85, 'Delta', 'DEL'], III: [20, -87, 'Isla', 'III'],
}
const month: MonthData = {
  'AAA-HUB': daily([480, 660, 120]), 'HUB-DDD': daily([700, 800, 100], [730, 850, 120]),
  'BBB-DD2': daily([600, 720, 180]), 'BBB-HUB': daily([1380, 30, 150]),
}
const atlas: Atlas = {
  airports, places: buildPlaces(airports), recent: month, recentMonth: '2026-10',
  months: new Map([[1, month]]), intl: { 'HUB-III': Array(12).fill(31), 'BBB-III': Array(12).fill(0) },
}
const opt: Options = { kinds: { nonstop: true, onestop: true, intl: true }, minConfidence: 'long', maxLayover: 300 }
const DAY = '2027-01-15'

describe('confidence', () => {
  it('follows the backtested tiers', () => {
    expect(classify(100, 100)).toBe('solid')
    expect(classify(100, 0)).toBe('maybe')
    expect(classify(0, 100)).toBe('long')
    expect(classify(10, 0)).toBeNull()
  })
})

describe('routing', () => {
  const from = (h: string, o = opt) => reach(atlas, networkFor(atlas, DAY), h, o)
  it('connects only when the layover fits', () => {
    const trips = from('AAA').get('DEL')!
    expect(trips).toHaveLength(1) // the 40-minute connection is rejected
    expect(trips[0]).toMatchObject({ kind: 'onestop', layover: 70, total: 120 + 70 + 120 })
    expect(from('AAA', { ...opt, maxLayover: 65 }).has('DEL')).toBe(false)
  })
  it('does not connect after a flight that lands past midnight', () => {
    expect(from('BBB').get('DEL')!.every((t) => t.kind === 'nonstop')).toBe(true)
  })
  it('marks international legs as unconfirmed', () => {
    expect(from('AAA').get('III')![0].kind).toBe('intl')
    expect(from('AAA', { ...opt, kinds: { ...opt.kinds, intl: false } }).has('III')).toBe(false)
  })
})

describe('shared destinations', () => {
  const find = (homes: string[], id: string, days = [DAY]) => explore(atlas, homes, days, opt).find((d) => d.place.id === id)
  it('matches across airports of one metro', () => expect(find(['AAA', 'BBB'], 'DEL')?.category).toBe('shared'))
  it('is gold when everyone flies nonstop', () => expect(find(['AAA', 'BBB'], 'HUB')?.category).toBe('gold'))
  it('counts someone who already lives there', () => expect(find(['AAA', 'HUB'], 'HUB')?.category).toBe('gold'))
  it('needs everyone on the same day', () => {
    const only = (wd: number, r: MonthData[string]) => r.map((s, i) => (i === wd ? s : 0)) as MonthData[string]
    const split = { 'AAA-HUB': only(4, month['AAA-HUB']), 'BBB-HUB': only(5, month['BBB-HUB']) }
    const a = { ...atlas, recent: split, months: new Map([[1, split]]), intl: {} }
    const d = explore(a, ['AAA', 'BBB'], ['2027-01-15', '2027-01-16'], opt).find((x) => x.place.id === 'HUB')
    expect(d?.category).toBe('solo')
  })
})

describe('published data', () => {
  const read = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'))
  const real = read('airports')
  const a: Atlas = { airports: real, places: buildPlaces(real), recent: read('m10'), recentMonth: '2026-10', months: new Map([[1, read('m01')]]), intl: read('intl') }
  it('has coordinates for every route and sane flights', () => {
    for (let m = 1; m <= 12; m++)
      for (const [route, slots] of Object.entries(read(`m${String(m).padStart(2, '0')}`) as MonthData)) {
        for (const c of route.split('-')) expect(real[c], c).toBeDefined()
        expect(slots).toHaveLength(7)
        for (const s of slots) if (s) for (const f of s[1]) expect(f[2] > 20 && f[2] < 480 && f[0] < 1440 && f[1] < 1440, route + f).toBe(true)
      }
  })
  it('finds shared places quickly', () => {
    const t = performance.now()
    const res = explore(a, ['DEN', 'PHL', 'ATL'], ['2027-01-15'], { ...opt, minConfidence: 'maybe' })
    console.log(res.length, 'destinations', Math.round(performance.now() - t), 'ms', res.slice(0, 12).map((d) => `${d.place.city}:${d.category}`).join(', '))
    expect(res.filter((d) => d.category === 'gold').length).toBeGreaterThan(3)
  })
})
