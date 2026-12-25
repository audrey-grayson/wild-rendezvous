export type Flight = [dep: number, arr: number, minutes: number]
export type Slot = 0 | [percent: number, flights: Flight[]]
export type MonthData = Record<string, Slot[]>
export type AirportRow = [lat: number, lon: number, city: string, metro: string]

/** How often flights with this history actually operated, from a backtest (see README). */
export type Confidence = 'solid' | 'maybe' | 'long'
export const CONFIDENCE_RANK: Record<Confidence, number> = { solid: 0, maybe: 1, long: 2 }

/**
 * 'separate' is two flights with a change of airport between them, so they need two bookings.
 * 'intl' trips include a leg whose operating days are not public.
 */
export type Kind = 'nonstop' | 'onestop' | 'separate' | 'intl'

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
  /** Finished work to reuse, for as long as the flight data stays the same. */
  cache?: RouteCache
}

/**
 * Flights repeat by weekday within a month, so each network, and each home's trips across it, is
 * solved once and shared by every date, plan and return check that needs it.
 */
export interface RouteCache { nets: Map<string, Network>; reaches: Map<string, Map<string, Trip[]>> }
export const newCache = (): RouteCache => ({ nets: new Map(), reaches: new Map() })
const CACHE_LIMIT = 400

function once<T>(map: Map<string, T>, key: string, make: () => T): T {
  const old = map.get(key)
  if (old !== undefined) return old
  if (map.size >= CACHE_LIMIT) map.delete(map.keys().next().value!)
  const value = make()
  map.set(key, value)
  return value
}

export interface Options {
  kinds: Record<Kind, boolean>
  minConfidence: Confidence
  maxLayover: number
}

/** Frontier has been seen selling 56 minute connections, so allow a little under that. */
export const MIN_LAYOVER = 45
/** Time to cross a city between two airports, with a fresh check-in. */
export const MIN_AIRPORT_CHANGE = 180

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

/** The same legs indexed by origin and by destination airport. */
export interface Network { from: Map<string, Leg[]>; to: Map<string, Leg[]> }

/** Every leg expected to operate on a date. */
export function networkFor(atlas: Atlas, iso: string): Network {
  const date = parseDay(iso)
  const weekday = (date.getDay() + 6) % 7
  const month = date.getMonth()
  const season = atlas.months.get(month + 1)
  if (!season) throw new Error(`Month ${month + 1} is not loaded`)
  const net: Network = { from: new Map(), to: new Map() }
  const index = (map: Map<string, Leg[]>, code: string, leg: Leg) => {
    const list = map.get(code)
    if (list) list.push(leg)
    else map.set(code, [leg])
  }
  const add = (leg: Leg) => { index(net.from, leg.from, leg); index(net.to, leg.to, leg) }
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
const KIND_RANK: Record<Kind, number> = { nonstop: 0, onestop: 1, separate: 2, intl: 3 }
/** The easiest kind of trip home across all the days someone could return. */
export const easiestBack = (ways: WayHome[]): Kind | null =>
  ways.reduce<Kind | null>((best, w) => (best === null || KIND_RANK[w.trips[0].kind] < KIND_RANK[best] ? w.trips[0].kind : best), null)
const compareTrips = (a: Trip, b: Trip) =>
  KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.legs.length - b.legs.length ||
  CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
  (a.total ?? 0) - (b.total ?? 0)

/**
 * All trips between a home place and everywhere else, best first, keyed by the other place.
 * Outbound by default; with `back`, trips that end at home.
 */
export function reach(atlas: Atlas, net: Network, homeId: string, opt: Options, back = false): Map<string, Trip[]> {
  const out = new Map<string, Trip[]>()
  const home = atlas.places.get(homeId)
  if (!home) return out
  const legsAt = back ? net.to : net.from
  const farEnd = (l: Leg) => (back ? l.from : l.to)
  const placeOf = (code: string) => atlas.places.get(atlas.airports[code][3])!
  const ok = (l: Leg) => l.perWeek !== undefined ? opt.kinds.intl : CONFIDENCE_RANK[l.confidence] <= CONFIDENCE_RANK[opt.minConfidence]
  const add = (place: string, trip: Trip) => {
    if (!opt.kinds[trip.kind]) return
    const list = out.get(place)
    if (list) list.push(trip)
    else out.set(place, [trip])
  }
  const direct = new Map<string, number>()
  const fromHome = (p: Place) => {
    let d = direct.get(p.id)
    if (d === undefined) direct.set(p.id, (d = miles(home, p)))
    return d
  }
  const step = (l: Leg, flight?: Flight) => ({ from: l.from, to: l.to, flight, perWeek: l.perWeek })
  for (const airport of home.airports) {
    for (const near of legsAt.get(airport) ?? []) {
      if (!ok(near)) continue
      const hub = placeOf(farEnd(near))
      if (hub.id === homeId) continue
      if (near.perWeek !== undefined) {
        add(hub.id, { kind: 'intl', confidence: near.confidence, legs: [step(near)] })
        continue // connections beyond an international leg can't be timed
      }
      for (const f of near.flights)
        add(hub.id, { kind: 'nonstop', confidence: near.confidence, legs: [step(near, f)], total: f[2] })

      for (const far of hub.airports.flatMap((code) => legsAt.get(code) ?? [])) {
        if (!ok(far)) continue
        const sameAirport = (back ? far.to : far.from) === farEnd(near)
        if (!sameAirport && far.perWeek !== undefined) continue
        const place = placeOf(farEnd(far))
        if (place.id === homeId || place.id === hub.id) continue
        if (fromHome(hub) + miles(hub, place) > fromHome(place) * 2 + 800) continue // skip absurd detours
        const confidence = worse(near.confidence, far.confidence)
        const [first, second] = back ? [far, near] : [near, far]
        if (far.perWeek !== undefined) {
          add(place.id, { kind: 'intl', confidence, legs: [step(first, first.flights[0]), step(second, second.flights[0])] })
          continue
        }
        for (const a of first.flights) {
          if (a[1] < a[0]) continue // lands after midnight, so no same-day connection
          for (const b of second.flights) {
            const layover = b[0] - a[1]
            if (layover < (sameAirport ? MIN_LAYOVER : MIN_AIRPORT_CHANGE) || layover > opt.maxLayover) continue
            const kind = sameAirport ? 'onestop' : 'separate'
            add(place.id, { kind, confidence, layover, total: a[2] + layover + b[2], legs: [step(first, a), step(second, b)] })
          }
        }
      }
    }
  }
  for (const trips of out.values()) trips.sort(compareTrips)
  return out
}

/** Minutes after midnight on the departure day that someone could first be at the destination. */
function earliestArrival(trips: Trip[]) {
  return Math.min(...trips.map((t) => {
    const f = t.legs[t.legs.length - 1].flight
    return t.kind === 'intl' || !f ? 0 : f[1] < f[0] ? f[1] + 1440 : f[1]
  }))
}

/** Destination categories, best first. */
export type Category = 'gold' | 'shared' | 'separate' | 'unsure' | 'some' | 'solo'
export const CATEGORY_RANK: Record<Category, number> = { gold: 0, shared: 1, separate: 2, unsure: 3, some: 4, solo: 5 }

export interface WayHome { day: string; trips: Trip[] }

export interface DayResult {
  category: Category
  /** Indexed like homes. null = can't make the trip; 'home' = already there. */
  trips: (Trip[] | 'home' | null)[]
  /** Indexed like homes: the days each person can fly back. Empty when returns aren't checked. */
  returns: WayHome[][]
  /** Indexed like homes: can fly in, but not back in time. */
  stranded: boolean[]
}

export interface Destination {
  place: Place
  category: Category
  bestDay: string
  days: Map<string, DayResult>
  /** Longest outbound journey anyone has on the best day, where times are known. */
  longest: number
}

export function categorize(trips: DayResult['trips'], returns: WayHome[][] = []): Category | null {
  const travelling = trips.filter((t): t is Trip[] => Array.isArray(t))
  if (!travelling.length) return null
  const there = trips.filter(Boolean).length
  if (there < trips.length) return there > 1 ? 'some' : 'solo'
  // A place is only as easy as its hardest journey, counting each person's best way home.
  const out = travelling.map((t) => KIND_RANK[t[0].kind])
  const back = returns.map(easiestBack).filter((k) => k !== null).map((k) => KIND_RANK[k])
  return (['gold', 'shared', 'separate', 'unsure'] as const)[Math.max(...out, ...back)]
}

export const returnDays = (day: string, nights: number) =>
  Array.from({ length: nights }, (_, i) => toIso(addDays(parseDay(day), i + 1)))

/** True when all homes can make it, however awkwardly. */
export const everyone = (c: Category | null) => c !== null && CATEGORY_RANK[c] <= CATEGORY_RANK.unsure

export type Scope = 'all' | 'overlap' | 'any'

/** An origin that at least one other person can reach always shows: whoever lives there just hosts. */
export function inScope(d: Destination, scope: Scope, homes: string[]) {
  if (homes.length < 2 || scope === 'any' || homes.includes(d.place.id)) return true
  return scope === 'overlap' ? d.category !== 'solo' : everyone(d.category)
}

export interface Exploration {
  destinations: Destination[]
  /** Places everyone can fly to that fail only because someone can't get home. */
  stranding: Place[]
}

/**
 * Shared destinations require everyone to be able to travel on the same date and, when
 * `nights` is above 0, each person to have a way back to their own home within that many nights.
 */
export function explore(atlas: Atlas, homes: string[], days: string[], opt: Options, nights = 0): Exploration {
  const found = new Map<string, Destination>()
  const reachable = new Set<string>()
  const cache = atlas.cache ?? newCache()
  const rules = `${Object.entries(opt.kinds).filter(([, on]) => on).map(([k]) => k).sort()}|${opt.minConfidence}|${opt.maxLayover}`
  const tripsOn = (day: string, back: boolean) => {
    const pattern = `${day.slice(0, 7)}/${parseDay(day).getDay()}`
    return homes.map((h) => once(cache.reaches, `${pattern}|${h}|${back}|${rules}`, () =>
      reach(atlas, once(cache.nets, pattern, () => networkFor(atlas, day)), h, opt, back)))
  }
  for (const day of days) {
    const reaches = tripsOn(day, false)
    const later = returnDays(day, nights).map((d) => ({ day: d, backs: tripsOn(d, true) }))
    for (const id of new Set(reaches.flatMap((r) => [...r.keys()]))) {
      const outbound = homes.map((h, i) => (h === id ? 'home' as const : reaches[i].get(id) ?? null))
      if (everyone(categorize(outbound))) reachable.add(id)
      const returns = outbound.map((t, i): WayHome[] => {
        if (!Array.isArray(t)) return []
        const landed = earliestArrival(t)
        return later.flatMap(({ day: d, backs }, n) => {
          let back = backs[i].get(id) ?? []
          // After an overnight arrival, the next morning's first flight may already be gone.
          if (n === 0) back = back.filter((b) => b.kind === 'intl' || b.legs[0].flight![0] + 1440 >= landed + MIN_LAYOVER)
          return back.length ? [{ day: d, trips: back }] : []
        })
      })
      const stranded = outbound.map((t, i) => nights > 0 && Array.isArray(t) && !returns[i].length)
      const trips = outbound.map((t, i) => (stranded[i] ? null : t))
      const category = categorize(trips, returns)
      if (!category) continue
      const longest = Math.max(...trips.map((t) => (Array.isArray(t) ? t[0].total ?? 0 : 0)))
      const result: DayResult = { category, trips, returns, stranded }
      const d = found.get(id)
      if (!d) found.set(id, { place: atlas.places.get(id)!, category, bestDay: day, days: new Map([[day, result]]), longest })
      else {
        d.days.set(day, result)
        const diff = CATEGORY_RANK[category] - CATEGORY_RANK[d.category]
        if (diff < 0 || (diff === 0 && longest < d.longest)) Object.assign(d, { category, bestDay: day, longest })
      }
    }
  }
  return {
    destinations: [...found.values()].sort((a, b) =>
      CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category] || a.longest - b.longest || a.place.city.localeCompare(b.place.city)),
    stranding: [...reachable].filter((id) => !everyone(found.get(id)?.category ?? null)).map((id) => atlas.places.get(id)!)
      .sort((a, b) => a.city.localeCompare(b.city)),
  }
}
