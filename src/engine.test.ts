import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Atlas, buildPlaces, classify, explore, type Flight, inScope, type MonthData, networkFor, newCache, type Options, reach } from './engine'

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
const opt: Options = { kinds: { nonstop: true, onestop: true, separate: true, intl: true }, minConfidence: 'long', maxLayover: 300 }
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
    expect(trips).toHaveLength(1) // the 40 minute connection is rejected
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

describe('separately booked flights', () => {
  const air: Atlas['airports'] = { ...airports, HB2: [39.1, -90, 'Hub', 'HUB'] }
  const trips = (legs: MonthData, o: Partial<Options> = {}, back = false) => {
    const a: Atlas = { ...atlas, airports: air, places: buildPlaces(air), recent: legs, months: new Map([[1, legs]]), intl: {} }
    return reach(a, networkFor(a, DAY), 'AAA', { ...opt, maxLayover: 720, ...o }, back).get('DEL')
  }
  const first = daily([480, 660, 120])
  it('counts any same-airport wait from 45 minutes to the chosen limit as 1 stop', () => {
    const wait = (m: number, max = 480) => trips({ 'AAA-HUB': first, 'HUB-DDD': daily([660 + m, 760 + m, 100]) }, { maxLayover: max })?.[0].kind
    expect([44, 45, 56, 254, 480, 481].map((m) => wait(m))).toEqual([undefined, 'onestop', 'onestop', 'onestop', 'onestop', undefined])
    expect(wait(254, 180)).toBeUndefined()
  })
  it('allows changing airports in one city with three hours to spare', () => {
    expect(trips({ 'AAA-HUB': first, 'HB2-DDD': daily([839, 939, 100]) })).toBeUndefined()
    const t = trips({ 'AAA-HUB': first, 'HB2-DDD': daily([840, 940, 100]) })![0]
    expect(t).toMatchObject({ kind: 'separate', layover: 180 })
    expect(t.legs.map((l) => l.from + l.to)).toEqual(['AAAHUB', 'HB2DDD'])
  })
  it('works on the way home and can be switched off', () => {
    const home = { 'DDD-HB2': daily([400, 500, 100]), 'HUB-AAA': daily([700, 760, 120]) }
    expect(trips(home, {}, true)![0].legs.map((l) => l.from + l.to)).toEqual(['DDDHB2', 'HUBAAA'])
    expect(trips(home, { kinds: { ...opt.kinds, separate: false } }, true)).toBeUndefined()
  })
})

describe('shared destinations', () => {
  const find = (homes: string[], id: string, days = [DAY]) => explore(atlas, homes, days, opt).destinations.find((d) => d.place.id === id)
  it('matches across airports of one metro', () => expect(find(['AAA', 'BBB'], 'DEL')?.category).toBe('shared'))
  it('is gold when everyone flies nonstop', () => expect(find(['AAA', 'BBB'], 'HUB')?.category).toBe('gold'))
  it('counts someone who already lives there', () => expect(find(['AAA', 'HUB'], 'HUB')?.category).toBe('gold'))
  it('needs everyone on the same day', () => {
    const only = (wd: number, r: MonthData[string]) => r.map((s, i) => (i === wd ? s : 0)) as MonthData[string]
    const split = { 'AAA-HUB': only(4, month['AAA-HUB']), 'BBB-HUB': only(5, month['BBB-HUB']) }
    const a = { ...atlas, recent: split, months: new Map([[1, split]]), intl: {} }
    const d = explore(a, ['AAA', 'BBB'], ['2027-01-15', '2027-01-16'], opt).destinations.find((x) => x.place.id === 'HUB')
    expect(d?.category).toBe('solo')
  })
})

describe('ways home', () => {
  // AAA and BBB both fly to HUB daily (Fri 15 Jan here). Each test chooses the flights back.
  const on = (wds: number[], ...f: Flight[]) => Array.from({ length: 7 }, (_, i) => (wds.includes(i) ? [100, f] : 0)) as MonthData[string]
  const run = (back: MonthData, nights: number, homes = ['AAA', 'BBB'], out: MonthData = { 'AAA-HUB': daily([480, 660, 120]), 'BBB-HUB': daily([480, 600, 150]) }) => {
    const m = { ...out, ...back }
    const r = explore({ ...atlas, recent: m, months: new Map([[1, m]]), intl: {} }, homes, [DAY], opt, nights)
    return { hub: r.destinations.find((d) => d.place.id === 'HUB'), stranding: r.stranding.map((p) => p.id) }
  }
  const SAT = 5, SUN = 6, MON = 0
  it('needs a return for every origin, not just one', () => {
    const r = run({ 'HUB-AAA': on([SUN], [900, 960, 150]) }, 3)
    expect(r.hub?.category).toBe('solo')
    expect(r.hub?.days.get(DAY)?.stranded).toEqual([false, true])
    expect(r.stranding).toEqual(['HUB'])
  })
  it('lets people go home on different days', () => {
    const r = run({ 'HUB-AAA': on([SUN], [900, 960, 150]), 'HUB-BBB': on([MON], [900, 1080, 120]) }, 3)
    expect(r.hub?.category).toBe('gold')
    expect(r.hub?.days.get(DAY)?.returns.map((w) => w.map((x) => x.day))).toEqual([['2027-01-17'], ['2027-01-18']])
  })
  it('respects the number of nights', () => {
    const back = { 'HUB-AAA': on([SUN], [900, 960, 150]), 'HUB-BBB': on([MON], [900, 1080, 120]) }
    expect(run(back, 2).hub?.category).toBe('solo')
    expect(run(back, 0).hub?.category).toBe('gold')
  })
  it('accepts a 1-stop return but does not call it nonstop', () => {
    const r = run({ 'HUB-AAA': on([SUN], [900, 960, 150]), 'HUB-DDD': on([SUN], [600, 700, 100]), 'DDD-BBB': on([SUN], [800, 960, 160]) }, 3)
    expect(r.hub?.category).toBe('shared')
    expect(r.hub?.days.get(DAY)?.returns[1][0].trips[0]).toMatchObject({ kind: 'onestop', layover: 100 })
    expect(r.hub?.days.get(DAY)?.returns[1][0].trips[0].legs.map((l) => l.from + l.to)).toEqual(['HUBDDD', 'DDDBBB'])
  })
  it('will not return on a flight that leaves before an overnight arrival', () => {
    const late: MonthData = { 'AAA-HUB': daily([1400, 330, 370]) }
    expect(run({ 'HUB-AAA': on([SAT], [345, 420, 150]) }, 1, ['AAA'], late).hub).toBeUndefined()
    expect(run({ 'HUB-AAA': on([SAT], [600, 660, 150]) }, 1, ['AAA'], late).hub?.category).toBe('gold')
  })
  it('does not ask a host to fly home', () => {
    expect(run({ 'HUB-AAA': on([SUN], [900, 960, 150]) }, 3, ['AAA', 'HUB']).hub?.category).toBe('gold')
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
  it('every way home really runs from the place to the right city', () => {
    const homes = ['DEN', 'PHL', 'ATL']
    for (const nights of [1, 3]) {
      const t = performance.now()
      const r = explore(a, homes, ['2027-01-12', '2027-01-15'], { ...opt, minConfidence: 'maybe' }, nights)
      console.log(nights, 'nights:', r.destinations.filter((d) => ['gold', 'shared', 'separate', 'unsure'].includes(d.category)).length, 'shared, stranding', r.stranding.map((p) => p.city).join(', '), Math.round(performance.now() - t), 'ms')
      for (const d of r.destinations) for (const [day, res] of d.days) homes.forEach((h, i) => {
        expect(Array.isArray(res.trips[i])).toBe(res.returns[i].length > 0)
        for (const w of res.returns[i]) for (const trip of w.trips) {
          expect(w.day > day).toBe(true)
          expect(d.place.airports).toContain(trip.legs[0].from)
          expect(a.places.get(h)!.airports).toContain(trip.legs[trip.legs.length - 1].to)
          if (trip.legs.length > 1) expect(real[trip.legs[0].to][3]).toBe(real[trip.legs[1].from][3])
        }
      })
    }
  })
  it('offers every origin as a destination for the other origins', () => {
    const homes = ['DEN', 'PHL', 'ATL']
    for (const nights of [0, 1, 3]) {
      const { destinations } = explore(a, homes, ['2027-01-15'], { ...opt, minConfidence: 'maybe' }, nights)
      homes.forEach((h, i) => {
        const d = destinations.find((x) => x.place.id === h)!
        expect(d, `${h} after ${nights}`).toBeDefined()
        const day = d.days.get('2027-01-15')!
        expect(day.trips[i]).toBe('home')
        homes.forEach((_, k) => { if (k !== i) expect(Array.isArray(day.trips[k])).toBe(true) })
      })
    }
  })
  it('always shows an origin that any other origin can reach', () => {
    const groups = [['DEN', 'FAR', 'BTV'], ['DEN', 'PHL', 'BOI', 'SJU'], ['ATL', 'ELP', 'TTN'], ['LAS', 'BUF', 'RNO', 'MCO', 'OMA', 'CLE']]
    let partial = 0
    for (const homes of groups.map((g) => g.filter((h) => a.places.has(h)))) {
      const day = '2027-01-15', o: Options = { ...opt, minConfidence: 'maybe', maxLayover: 480 }
      const found = explore(a, homes, [day], o).destinations
      const net = networkFor(a, day)
      for (const h of homes) {
        const visitors = homes.filter((x) => x !== h && reach(a, net, x, o).has(h))
        const d = found.find((x) => x.place.id === h)
        expect(Boolean(d), `${h} in ${homes}`).toBe(visitors.length > 0)
        if (!d) continue
        if (d.category === 'some') partial++
        for (const scope of ['all', 'overlap', 'any'] as const) expect(inScope(d, scope, homes)).toBe(true)
        expect(d.days.get(day)!.trips[homes.indexOf(h)]).toBe('home')
      }
      for (const d of found) if (!homes.includes(d.place.id) && ['some', 'solo'].includes(d.category)) expect(inScope(d, 'all', homes)).toBe(false)
    }
    console.log('origins only some can reach:', partial)
    expect(partial).toBeGreaterThan(0)
  })
  it('gives the same answer when it reuses earlier work', () => {
    const saved: Atlas = { ...a, cache: newCache() }
    const plans: [string[], string[], Partial<Options>, number][] = [
      [['DEN', 'PHL', 'ATL'], ['2027-01-15'], {}, 3], [['DEN', 'PHL', 'ATL', 'LAS'], ['2027-01-15'], {}, 3],
      [['LAS', 'DEN'], ['2027-01-08', '2027-01-15'], {}, 5], [['DEN', 'PHL', 'ATL', 'LAS'], ['2027-01-15'], { maxLayover: 120 }, 3],
      [['DEN', 'PHL', 'ATL', 'LAS'], ['2027-01-15'], { kinds: { ...opt.kinds, onestop: false } }, 0], [['DEN', 'PHL', 'ATL', 'LAS'], ['2027-01-15'], { minConfidence: 'solid' }, 3],
    ]
    for (const [homes, days, o, nights] of plans) expect(explore(saved, homes, days, { ...opt, ...o }, nights)).toEqual(explore(a, homes, days, { ...opt, ...o }, nights))
    const solved = saved.cache!.reaches.size
    explore(saved, ['DEN', 'PHL', 'ATL'], ['2027-01-15'], opt, 3)
    expect(saved.cache!.reaches.size).toBe(solved)
  })
  it('stays fast at the limits', () => {
    const t = performance.now()
    const days = Array.from({ length: 7 }, (_, i) => `2027-01-${10 + i}`)
    explore(a, ['DEN', 'PHL', 'ATL', 'CHI', 'LAS', 'NYC'], days, { ...opt, maxLayover: 720 }, 7)
    const ms = performance.now() - t
    console.log('six homes, seven days, seven nights:', Math.round(ms), 'ms')
    expect(ms).toBeLessThan(4000)
  })
  it('finds shared places quickly', () => {
    const t = performance.now()
    const { destinations: res } = explore(a, ['DEN', 'PHL', 'ATL'], ['2027-01-15'], { ...opt, minConfidence: 'maybe' })
    console.log(res.length, 'destinations', Math.round(performance.now() - t), 'ms', res.slice(0, 12).map((d) => `${d.place.city}:${d.category}`).join(', '))
    expect(res.filter((d) => d.category === 'gold').length).toBeGreaterThan(3)
  })
})
