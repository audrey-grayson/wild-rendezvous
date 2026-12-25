import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, CATEGORY_RANK, type Category, type Confidence, type Destination, easiestBack, everyone, type Exploration, explore, inScope, type Kind, type Options, parseDay, type Place, returnDays, type Scope, toIso, type Trip } from './engine'
import MapView, { type Layout } from './MapView'
import { CATEGORIES, clock, CONFIDENCES, duration, HOME_LETTERS, isPeak, KINDS, SHAPES } from './theme'
import { useAtlas } from './useAtlas'

const MAX_HOMES = 6
const MAX_DAYS = 7
const NIGHTS = [1, 2, 3, 4, 5, 7]

function readHash(today: string) {
  const q = new URLSearchParams(location.hash.slice(1))
  const list = (k: string) => [...new Set((q.get(k) ?? '').split(',').filter(Boolean))]
  const days = list('on').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && toIso(parseDay(d)) === d && d >= today).sort().slice(0, MAX_DAYS)
  const back = Number(q.get('back') ?? 3)
  return { nights: back === 0 || NIGHTS.includes(back) ? back : 3, homes: q.has('from') ? list('from').slice(0, MAX_HOMES) : ['DEN', 'PHL', 'ATL'], days }
}

const dayName = (iso: string, long = false) =>
  parseDay(iso).toLocaleDateString('en-US', long ? { weekday: 'long', month: 'long', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' })

const Badge = ({ category }: { category: Category }) => (
  <svg className="badge" viewBox="-11 -11 22 22" aria-hidden="true"><path d={SHAPES[category]} fill={CATEGORIES[category].color} /></svg>
)

function HomePicker({ places, homes, onChange }: { places: Place[]; homes: string[]; onChange: (h: string[]) => void }) {
  const [text, setText] = useState('')
  const [miss, setMiss] = useState(false)
  const name = (p: Place) => `${p.city} (${p.airports.join(', ')})`
  const add = (value: string, loose: boolean) => {
    const v = value.trim().toLowerCase()
    if (!v) return
    const hit = places.find((p) => name(p).toLowerCase() === v) ??
      (loose ? places.find((p) => p.airports.some((a) => a.toLowerCase() === v)) ?? places.find((p) => p.city.toLowerCase().startsWith(v)) : undefined)
    if (!hit) { setMiss(loose); return }
    if (!homes.includes(hit.id)) onChange([...homes, hit.id])
    setText('')
    setMiss(false)
  }
  return (
    <section>
      <h2>Flying from</h2>
      <ul className="homes">
        {homes.map((h, i) => {
          const p = places.find((x) => x.id === h)
          return p && (
            <li key={h}><b>{HOME_LETTERS[i]}</b>{p.city}
              <button onClick={() => onChange(homes.filter((x) => x !== h))} aria-label={`Remove ${p.city}`}>×</button></li>
          )
        })}
      </ul>
      {homes.length < MAX_HOMES ? (
        <form onSubmit={(e) => { e.preventDefault(); add(text, true) }}>
          <input id="home" list="cities" value={text} placeholder="Add a home city or airport code" aria-label="Add a home city" autoComplete="off"
            onChange={(e) => { setText(e.target.value); setMiss(false); add(e.target.value, false) }} />
          <button type="submit">Add</button>
          <datalist id="cities">{places.filter((p) => !homes.includes(p.id)).map((p) => <option key={p.id} value={name(p)} />)}</datalist>
        </form>
      ) : <p className="note">Six home cities is the limit.</p>}
      {miss && <p className="note" role="status">Frontier hasn't flown there in the past year. Try a nearby city.</p>}
    </section>
  )
}

function DayPicker({ today, days, onChange }: { today: string; days: string[]; onChange: (d: string[]) => void }) {
  const strip = Array.from({ length: 14 }, (_, i) => toIso(addDays(parseDay(today), i)))
  const all = [...strip, ...days.filter((d) => !strip.includes(d))]
  const toggle = (d: string) => {
    if (days.includes(d)) { if (days.length > 1) onChange(days.filter((x) => x !== d)) }
    else if (days.length < MAX_DAYS) onChange([...days, d].sort())
  }
  return (
    <section>
      <h2>Travel days</h2>
      <div className="days">
        {all.map((d, i) => {
          const date = parseDay(d)
          return (
            <button key={d} aria-pressed={days.includes(d)} disabled={!days.includes(d) && days.length >= MAX_DAYS} onClick={() => toggle(d)}
              aria-label={`${dayName(d, true)}${i < 2 ? ', domestic booking open' : ''}${isPeak(d) ? ', peak day' : ''}`} className={i < 2 ? 'open' : ''}>
              <span>{date.toLocaleDateString('en-US', { weekday: 'short' })}</span><b>{date.getDate()}</b>
              <i>{isPeak(d) ? 'peak $' : date.toLocaleDateString('en-US', { month: 'short' })}</i>
            </button>
          )
        })}
      </div>
      <label className="later">A later day
        <input id="later" type="date" min={today} max={toIso(addDays(parseDay(today), 330))} disabled={days.length >= MAX_DAYS}
          onChange={(e) => { const v = e.target.value; if (v >= today && v <= toIso(addDays(parseDay(today), 330)) && !days.includes(v)) onChange([...days, v].sort()) }} />
      </label>
      <p className="note">Underlined days are inside the standard GoWild domestic window, which opens the day before you fly. International opens 10 days before.</p>
    </section>
  )
}

const flightsLink = (from: string, to: string, day: string) =>
  `https://www.google.com/travel/flights?q=${encodeURIComponent(`Frontier flights from ${from} to ${to} on ${day} one way`)}`

function TripLine({ trip, day, showDay }: { trip: Trip; day: string; showDay?: boolean }) {
  const first = trip.legs[0], last = trip.legs[trip.legs.length - 1]
  const perWeek = trip.legs.find((l) => l.perWeek !== undefined)?.perWeek
  const changes = trip.legs.length > 1 && first.to !== last.from
  return (
    <li>
      <span className="dot" style={{ background: KINDS[trip.kind].color }} />
      <div>
        {showDay && <strong>{dayName(day)}: </strong>}
        <b>{first.from}{trip.legs.length > 1 && ` → ${first.to}`}{changes && `, then ${last.from}`} → {last.to}</b>{' '}
        {trip.kind === 'intl'
          ? <>about {Math.max(1, Math.round(perWeek!))} a week, days not published</>
          : <>~{clock(first.flight![0])} to {clock(last.flight![1])}{last.flight![1] < last.flight![0] && ' next day'} · {duration(trip.total!)}{trip.layover !== undefined && ` (${duration(trip.layover)} ${changes ? 'to change airports' : 'layover'})`}</>}
        <small>{trip.kind === 'intl' ? 'Unconfirmed' : `${CONFIDENCES[trip.confidence].label}, ${CONFIDENCES[trip.confidence].odds}${trip.legs.length > 1 ? ' per flight' : ''}`} · {trip.kind === 'separate'
          ? <>Book separately: {trip.legs.map((l, i) => <span key={i}>{i > 0 && ' and '}<a href={flightsLink(l.from, l.to, day)} target="_blank" rel="noreferrer">{l.from} to {l.to}</a></span>)}</>
          : <a href={flightsLink(first.from, last.to, day)} target="_blank" rel="noreferrer">Check flights</a>}</small>
      </div>
    </li>
  )
}

function Detail({ dest, homes, places, nights, onClose }: { dest: Destination; homes: string[]; places: Map<string, Place>; nights: number; onClose: () => void }) {
  const best = [...dest.days].sort((a, b) => CATEGORY_RANK[a[1].category] - CATEGORY_RANK[b[1].category] || a[0].localeCompare(b[0]))
  return (
    <section className="detail" aria-live="polite">
      <button className="back" onClick={onClose}>← All places</button>
      <h2 className="place">{dest.place.city}</h2>
      {best.map(([day, result]) => (
        <div key={day} className="day">
          <h3><Badge category={result.category} />{dayName(day, true)}{isPeak(day) && <em>Peak day</em>}</h3>
          <p>{CATEGORIES[result.category].label(homes.length, nights > 0)}</p>
          {homes.map((h, i) => {
            const trips = result.trips[i], ways = result.returns[i] ?? []
            return (
              <div key={h} className="from"><h4><b>{HOME_LETTERS[i]}</b>{places.get(h)!.city}</h4>
                {trips === 'home' ? <p>Already there, so they're hosting.</p>
                  : result.stranded[i] ? <p className="stuck">Can fly in, but no way home by {dayName(toIso(addDays(parseDay(day), nights)))}.</p>
                    : !trips ? <p>No match with these filters.</p>
                      : <>
                        {nights > 0 && <h5>Getting there</h5>}
                        <ul>{trips.slice(0, 3).map((t, k) => <TripLine key={k} trip={t} day={day} />)}{trips.length > 3 && <li className="more">and {trips.length - 3} more {trips.length === 4 ? 'option' : 'options'}</li>}</ul>
                        {nights > 0 && <>
                          <h5>Getting home</h5>
                          <ul>{ways.slice(0, 3).map((w) => <TripLine key={w.day} trip={w.trips[0]} day={w.day} showDay />)}
                            {ways.length > 3 && <li className="more">also {ways.slice(3).map((w) => dayName(w.day)).join('; ')}</li>}</ul>
                        </>}
                      </>}
              </div>
            )
          })}
        </div>
      ))}
    </section>
  )
}

export default function App() {
  const today = toIso(new Date())
  const [initial] = useState(() => readHash(today))
  const [homes, setHomes] = useState(initial.homes)
  const [days, setDays] = useState(initial.days.length ? initial.days : [toIso(addDays(parseDay(today), 1))])
  const [kinds, setKinds] = useState<Options['kinds']>({ nonstop: true, onestop: true, separate: true, intl: true })
  const [minConfidence, setMinConfidence] = useState<Confidence>('maybe')
  const [maxLayover, setMaxLayover] = useState(480)
  const [nights, setNights] = useState(initial.nights)
  const [scope, setScope] = useState<Scope>('all')
  const [layout, setLayout] = useState<Layout>('map')
  const [selected, setSelected] = useState<string | null>(null)
  const hoverMap = useRef<((id: string | null) => void) | null>(null)
  const setHover = (id: string | null) => hoverMap.current?.(id)
  const [find, setFind] = useState('')
  const [copied, setCopied] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const dates = useMemo(() => [...new Set(days.flatMap((d) => [d, ...returnDays(d, nights)]))], [days, nights])
  const { atlas, error, retry } = useAtlas(dates)


  const places = useMemo(() => {
    if (!atlas) return []
    const domestic = new Set([...Object.keys(atlas.recent), ...[...atlas.months.values()].flatMap((m) => Object.keys(m))].map((r) => atlas.airports[r.split('-')[0]][3]))
    return [...atlas.places.values()].filter((p) => domestic.has(p.id)).sort((a, b) => a.city.localeCompare(b.city))
  }, [atlas])
  const validHomes = useMemo(() => (atlas ? homes.filter((h) => atlas.places.has(h)) : []), [atlas, homes])
  useEffect(() => {
    if (atlas) history.replaceState(null, '', `#from=${validHomes.join()}&on=${days.join()}&back=${nights}`)
  }, [atlas, validHomes, days, nights])
  const ready = atlas && dates.every((d) => atlas.months.has(parseDay(d).getMonth() + 1))

  // While another month loads, keep showing the last results so the map doesn't blank or lose its zoom.
  const last = useRef<(Exploration & { homes: string[]; nights: number }) | null>(null)
  const current = useMemo(() => (ready ? { homes: validHomes, nights, ...explore(atlas, validHomes, days, { kinds, minConfidence, maxLayover }, nights) } : null),
    [ready, atlas, validHomes, days, nights, kinds, minConfidence, maxLayover])
  useEffect(() => { if (current) last.current = current }, [current])
  const result = current ?? last.current
  const from = useMemo(() => result?.homes ?? [], [result])
  const found = useMemo(() => result?.destinations ?? [], [result])
  const shown = useMemo(() => found.filter((d) => inScope(d, scope, from)),
    [found, scope, from])
  const listed = shown.filter((d) => `${d.place.city} ${d.place.airports.join(' ')}`.toLowerCase().includes(find.trim().toLowerCase()))
  const picked = shown.find((d) => d.place.id === selected) ?? null
  const counts = shown.reduce<Partial<Record<Category, number>>>((c, d) => ({ ...c, [d.category]: (c[d.category] ?? 0) + 1 }), {})
  const allReach = shown.filter((d) => everyone(d.category)).length
  const partHomes = scope === 'all' && from.length > 1 ? shown.filter((d) => !everyone(d.category)) : []
  const checked = (result?.nights ?? 0) > 0
  const pickedId = picked?.place.id
  useEffect(() => {
    if (pickedId) panel.current?.querySelector('.results')?.scrollIntoView({ block: 'start' })
  }, [pickedId])
  const legend = from.length > 0 && (
    <ul className="legend" aria-label="Legend">
      {(Object.keys(CATEGORIES) as Category[]).filter((c) => counts[c]).map((c) => <li key={c}><Badge category={c} />{CATEGORIES[c].label(from.length, checked)} <b>{counts[c]}</b></li>)}
    </ul>
  )
  const share = async () => {
    try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 2000) }
    catch { prompt('Copy this link', location.href) }
  }

  return (
    <main>
      <aside ref={panel}>
        <header>
          <svg viewBox="0 0 400 150" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
            <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#e9573a" /><stop offset="1" stopColor="#ffb443" /></linearGradient></defs>
            <rect width="400" height="150" fill="url(#sky)" /><circle cx="318" cy="66" r="27" fill="#ffe08a" />
            <path d="M0 104 48 78l36 18 58-46 44 40 34-22 52 34 48-36 80 40v44H0Z" fill="#c4503f" />
            <path d="M0 124c50-26 92-18 140-4s110-24 162-10 70 6 98-6v46H0Z" fill="#2f6b5e" />
            <path d="M0 140c70-16 130 4 200-2s130-14 200 0v12H0Z" fill="#0f3f4a" />
            <path d="M28 142l9-30 9 30ZM48 145l7-23 7 23ZM352 142l9-32 9 32ZM374 144l7-22 7 22Z" fill="#0f3f4a" />
          </svg>
          <h1>Wild Rendezvous</h1>
        </header>
        <div className="body">
          <p className="lede">Where can everyone fly on Frontier with a GoWild pass, on the same day?</p>
          {atlas && <HomePicker places={places} homes={validHomes} onChange={(h) => { setHomes(h); setSelected(null) }} />}
          <DayPicker today={today} days={days} onChange={setDays} />
          <section>
            <h2><label htmlFor="nights">Getting home</label></h2>
            <select id="nights" value={nights} onChange={(e) => setNights(Number(e.target.value))}>
              {NIGHTS.map((n) => <option key={n} value={n}>{n === 1 ? 'Everyone can fly home after 1 night' : `Everyone can fly home within ${n} nights`}</option>)}
              <option value={0}>Don't check return flights</option>
            </select>
            {nights > 0 && <p className="note">Checked separately for each city. People can go home on different days.</p>}
          </section>
          <details>
            <summary>Filters</summary>
            <fieldset><legend>Connections</legend>
              {(Object.keys(KINDS) as Kind[]).map((k) => (
                <label key={k}><input id={`kind-${k}`} type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} />
                  <svg width="30" height="8" aria-hidden="true"><path d="M2 4H28" stroke={KINDS[k].color} strokeWidth="4" strokeDasharray={KINDS[k].dash} strokeLinecap="round" /></svg>{KINDS[k].label}</label>
              ))}
            </fieldset>
            <label className="row">Include flights that are
              <select id="confidence" value={minConfidence} onChange={(e) => setMinConfidence(e.target.value as Confidence)}>
                <option value="solid">Solid only</option><option value="maybe">Solid or maybe</option><option value="long">Anything, even long shots</option>
              </select></label>
            <label className="row">Longest layover
              <select id="layover" value={maxLayover} onChange={(e) => setMaxLayover(Number(e.target.value))}>
                {[2, 3, 5, 8, 12].map((h) => <option key={h} value={h * 60}>{h} hours</option>)}
              </select></label>
          </details>

          <div className="results">
            {error ? <p className="empty">The flight data didn't load. <button className="link" onClick={retry}>Try again</button></p>
              : !atlas || !result ? <p className="empty">Unfolding the map…</p>
                : !from.length ? <p className="empty">Add a home city to see where it leads.</p>
                  : picked ? <Detail dest={picked} nights={result.nights} homes={from} places={atlas.places} onClose={() => setSelected(null)} />
                    : (
                      <section>
                        <h2>{from.length > 1 && scope === 'all' ? `${allReach} ${allReach === 1 ? 'place' : 'places'} you can all reach` : `${shown.length} ${shown.length === 1 ? 'place' : 'places'} to go`}</h2>
                        {partHomes.length > 0 && <p className="note part">Plus {partHomes.length === 1 ? 'a home city' : 'home cities'} only some of you can reach: {partHomes.map((d) => d.place.city).join('; ')}.</p>}
                        {legend}
                        {from.length > 1 && (
                          <div className="tabs" role="group" aria-label="Which places to show">
                            {([['all', 'All of us'], ['overlap', 'Two or more'], ['any', 'Anyone']] as const).map(([v, l]) => <button key={v} aria-pressed={scope === v} onClick={() => setScope(v)}>{l}</button>)}
                          </div>
                        )}
                        {shown.length > 8 && <input id="find" type="search" placeholder="Find a destination" aria-label="Find a destination" value={find} onChange={(e) => setFind(e.target.value)} />}
                        {result.stranding.length > 0 && scope === 'all' && from.length > 0 && (
                          <details className="stranding"><summary>{result.stranding.length} left out: no way home in time</summary>
                            <p>{from.length > 1 ? 'You can all fly in, but at least one of you has' : 'You can fly in, but have'} no flight back within {result.nights === 1 ? '1 night' : `${result.nights} nights`}: {result.stranding.map((p) => p.city).join('; ')}.</p></details>
                        )}
                        {!shown.length && <p className="empty">Nothing matches. Try another day, more nights, a longer layover, or places two or more of you can reach.</p>}
                        <ul className="list">
                          {listed.map((d) => (
                            <li key={d.place.id}><button onClick={() => { setHover(null); setSelected(d.place.id) }}
                              onMouseEnter={() => setHover(d.place.id)} onMouseLeave={() => setHover(null)}
                              onFocus={() => setHover(d.place.id)} onBlur={() => setHover(null)}>
                              <Badge category={d.category} />
                              <span className="name">{d.place.city}<small>{days.length > 1 ? `Best ${dayName(d.bestDay)}` : CATEGORIES[d.category].label(from.length, checked)}{d.longest > 0 && ` · ${from.length > 1 ? 'longest ' : ''}${duration(d.longest)}`}</small></span>
                              <span className="who">{d.days.get(d.bestDay)!.trips.map((t, i) => {
                                const day = d.days.get(d.bestDay)!
                                const there = Array.isArray(t) ? t[0].kind : null
                                const back = easiestBack(day.returns[i])
                                const what = t === 'home' ? 'lives here' : !there ? (day.stranded[i] ? 'no way home in time' : 'no flight')
                                  : back && back !== there ? `${KINDS[there].label} there, ${KINDS[back].label} home` : KINDS[there].label
                                const style = t === 'home' ? { background: '#fff', borderColor: '#10333b' }
                                  : there ? { background: `linear-gradient(90deg, ${KINDS[there].color} 50%, ${KINDS[back ?? there].color} 50%)` } : undefined
                                return <i key={i} title={`${atlas.places.get(from[i])!.city}: ${what}`} aria-label={`${HOME_LETTERS[i]} ${what}`} style={style} className={t ? '' : 'none'}>{HOME_LETTERS[i]}</i>
                              })}</span>
                            </button></li>
                          ))}
                        </ul>
                      </section>
                    )}
          </div>
          <footer>
            <p>This is a forecast, not live seats. It compares {atlas ? parseDay(`${atlas.recentMonth}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'the latest month'} with last year's flights in the month you're travelling, using US Bureau of Transportation Statistics records. Times are from those past flights. Always confirm with <a href="https://www.flyfrontier.com/" target="_blank" rel="noreferrer">Frontier</a>, including the flight home.</p>
            <p>Two flights through the same airport count as 1 stop, but Frontier may not sell every pairing as one trip. Trips that change airports within a city need two bookings, and a delay on the first flight won't protect the second.</p>
            <p>Peak days are from Frontier's 2027 pass; other passes may have blackout dates. An unofficial fan project, not affiliated with Frontier Airlines.</p>
          </footer>
        </div>
      </aside>
      <div className="stage">
        {atlas && result && <MapView atlas={atlas} homes={from} destinations={shown} layout={layout} selected={picked?.place.id ?? null} onSelect={setSelected} hoverFrom={hoverMap} />}
        <div className="top">
          <div className="tabs dark" role="group" aria-label="View"><button aria-pressed={layout === 'map'} onClick={() => setLayout('map')}>Map</button><button aria-pressed={layout === 'graph'} onClick={() => setLayout('graph')}>Graph</button></div>
          <button className="share" onClick={share}>{copied ? 'Link copied' : 'Share plan'}</button>
        </div>
        {legend}
      </div>
    </main>
  )
}
