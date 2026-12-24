export type Flight = [dep: number, arr: number, minutes: number]
export type Slot = 0 | [percent: number, flights: Flight[]]
export type MonthData = Record<string, Slot[]>
export type AirportRow = [lat: number, lon: number, city: string, metro: string]

/** How often flights with this history actually operated, from a backtest (see README). */
export type Confidence = 'solid' | 'maybe' | 'long'
export const CONFIDENCE_RANK: Record<Confidence, number> = { solid: 0, maybe: 1, long: 2 }

/** 'intl' trips include a leg whose operating days are not public. */
export type Kind = 'nonstop' | 'onestop' | 'intl'

export interface Leg {
  from: string
  to: string
  confidence: Confidence
  /** Empty for international legs. */
  flights: Flight[]
  /** International legs only: average departures per week in this calendar month. */
  perWeek?: number
}

export interface Trip {
  kind: Kind
  confidence: Confidence
  legs: { from: string; to: string; flight?: Flight; perWeek?: number }[]
  layover?: number
  total?: number
}

export interface Place { id: string; city: string; airports: string[]; lat: number; lon: number }

export interface Atlas {
  airports: Record<string, AirportRow>
  places: Map<string, Place>
  recent: MonthData
  recentMonth: string
  months: Map<number, MonthData>
  intl: Record<string, number[]>
}

export interface Options {
  kinds: Record<Kind, boolean>
  minConfidence: Confidence
  maxLayover: number
}

export const MIN_LAYOVER = 60

export function buildPlaces(airports: Record<string, AirportRow>): Map<string, Place> {
  const places = new Map<string, Place>()
  for (const [code, [lat, lon, city, id]] of Object.entries(airports)) {
    const p = places.get(id)
    if (!p) places.set(id, { id, city, airports: [code], lat, lon })
    else {
      const n = p.airports.push(code)
      p.lat += (lat - p.lat) / n
      p.lon += (lon - p.lon) / n
    }
  }
  return places
}

export const parseDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** recent = share flown in the newest month; season = share flown in the same month last year. */
export function classify(recent: number, season: number): Confidence | null {
  if (recent >= 75 && season >= 75) return 'solid'
  if (recent >= 75 || (recent > 0 && season >= 75) || (recent >= 25 && season >= 25)) return 'maybe'
  if (recent >= 25 || season >= 25) return 'long'
  return null
}

export type Network = Map<string, Leg[]>

/** Every leg expected to operate on a date, keyed by origin airport. */
export function networkFor(atlas: Atlas, iso: string): Network {
  const date = parseDay(iso)
  const weekday = (date.getDay() + 6) % 7
  const month = date.getMonth()
  const season = atlas.months.get(month + 1)
  if (!season) throw new Error(`Month ${month + 1} is not loaded`)
  const net: Network = new Map()
  const add = (leg: Leg) => {
    const list = net.get(leg.from)
    if (list) list.push(leg)
    else net.set(leg.from, [leg])
  }
  for (const route of new Set([...Object.keys(atlas.recent), ...Object.keys(season)])) {
    const r = atlas.recent[route]?.[weekday] || 0
    const s = season[route]?.[weekday] || 0
    const confidence = classify(r ? r[0] : 0, s ? s[0] : 0)
    if (!confidence) continue
    const [from, to] = route.split('-')
    add({ from, to, confidence, flights: r ? r[1] : s ? s[1] : [] })
  }
  const daysInMonth = new Date(date.getFullYear(), month + 1, 0).getDate()
  for (const [route, counts] of Object.entries(atlas.intl)) {
    if (!counts[month]) continue
    const [from, to] = route.split('-')
    add({ from, to, confidence: 'maybe', flights: [], perWeek: (counts[month] * 7) / daysInMonth })
  }
  return net
}

export function miles(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 7918 * Math.asin(Math.sqrt(h))
}

const worse = (a: Confidence, b: Confidence) => (CONFIDENCE_RANK[a] >= CONFIDENCE_RANK[b] ? a : b)
const KIND_RANK: Record<Kind, number> = { nonstop: 0, onestop: 1, intl: 2 }
const compareTrips = (a: Trip, b: Trip) =>
  KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.legs.length - b.legs.length ||
  CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
  (a.total ?? 0) - (b.total ?? 0)

/** All trips from a home place, best first, keyed by destination place. */
export function reach(atlas: Atlas, net: Network, homeId: string, opt: Options): Map<string, Trip[]> {
  const out = new Map<string, Trip[]>()
  const home = atlas.places.get(homeId)
  if (!home) return out
  const placeOf = (code: string) => atlas.places.get(atlas.airports[code][3])!
  const ok = (l: Leg) => l.perWeek !== undefined ? opt.kinds.intl : CONFIDENCE_RANK[l.confidence] <= CONFIDENCE_RANK[opt.minConfidence]
  const add = (dest: string, trip: Trip) => {
    if (!opt.kinds[trip.kind]) return
    const list = out.get(dest)
    if (list) list.push(trip)
    else out.set(dest, [trip])
  }
  for (const airport of home.airports) {
    for (const first of net.get(airport) ?? []) {
      if (!ok(first)) continue
      const hub = placeOf(first.to)
      if (hub.id === homeId) continue
      if (first.perWeek !== undefined) {
        add(hub.id, { kind: 'intl', confidence: first.confidence, legs: [{ from: airport, to: first.to, perWeek: first.perWeek }] })
        continue // connecting onward from an international leg can't be timed
      }
      for (const f of first.flights)
        add(hub.id, { kind: 'nonstop', confidence: first.confidence, legs: [{ from: airport, to: first.to, flight: f }], total: f[2] })

      for (const second of net.get(first.to) ?? []) {
        if (!ok(second)) continue
        const dest = placeOf(second.to)
        if (dest.id === homeId || dest.id === hub.id) continue
        const direct = miles(home, dest)
        if (miles(home, hub) + miles(hub, dest) > direct * 2 + 800) continue // skip absurd detours
        const confidence = worse(first.confidence, second.confidence)
        if (second.perWeek !== undefined) {
          const f = first.flights[0]
          add(dest.id, { kind: 'intl', confidence, legs: [{ from: airport, to: first.to, flight: f }, { from: second.from, to: second.to, perWeek: second.perWeek }] })
          continue
        }
        for (const a of first.flights) {
          if (a[1] < a[0]) continue // lands after midnight, so no same-day connection
          for (const b of second.flights) {
            const layover = b[0] - a[1]
            if (layover < MIN_LAYOVER || layover > opt.maxLayover) continue
            add(dest.id, {
              kind: 'onestop', confidence, layover, total: a[2] + layover + b[2],
              legs: [{ from: airport, to: first.to, flight: a }, { from: second.from, to: second.to, flight: b }],
            })
          }
        }
      }
    }
  }
  for (const trips of out.values()) trips.sort(compareTrips)
  return out
}

/** Destination categories, best first. */
export type Category = 'gold' | 'shared' | 'unsure' | 'some' | 'solo'
export const CATEGORY_RANK: Record<Category, number> = { gold: 0, shared: 1, unsure: 2, some: 3, solo: 4 }

export interface DayResult {
  category: Category
  /** Indexed like homes. null = can't get there; 'home' = already there. */
  trips: (Trip[] | 'home' | null)[]
}

export interface Destination {
  place: Place
  category: Category
  bestDay: string
  days: Map<string, DayResult>
  /** Longest journey anyone has on the best day, where times are known. */
  longest: number
}

export function categorize(trips: DayResult['trips']): Category | null {
  const travelling = trips.filter((t): t is Trip[] => Array.isArray(t))
  if (!travelling.length) return null
  const there = trips.filter(Boolean).length
  if (there < trips.length) return there > 1 ? 'some' : 'solo'
  if (travelling.some((t) => t[0].kind === 'intl')) return 'unsure'
  return travelling.every((t) => t[0].kind === 'nonstop') ? 'gold' : 'shared'
}

/** Shared destinations require everyone to be able to travel on the same date. */
export function explore(atlas: Atlas, homes: string[], days: string[], opt: Options): Destination[] {
  const found = new Map<string, Destination>()
  for (const day of days) {
    const net = networkFor(atlas, day)
    const reaches = homes.map((h) => reach(atlas, net, h, opt))
    for (const id of new Set(reaches.flatMap((r) => [...r.keys()]))) {
      const trips = homes.map((h, i) => (h === id ? 'home' as const : reaches[i].get(id) ?? null))
      const category = categorize(trips)
      if (!category) continue
      const longest = Math.max(...trips.map((t) => (Array.isArray(t) ? t[0].total ?? 0 : 0)))
      const result: DayResult = { category, trips }
      const d = found.get(id)
      if (!d) found.set(id, { place: atlas.places.get(id)!, category, bestDay: day, days: new Map([[day, result]]), longest })
      else {
        d.days.set(day, result)
        const diff = CATEGORY_RANK[category] - CATEGORY_RANK[d.category]
        if (diff < 0 || (diff === 0 && longest < d.longest)) Object.assign(d, { category, bestDay: day, longest })
      }
    }
  }
  return [...found.values()].sort((a, b) =>
    CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category] || a.longest - b.longest || a.place.city.localeCompare(b.place.city))
}
