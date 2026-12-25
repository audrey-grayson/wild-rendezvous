import { useEffect, useState } from 'react'
import { type Atlas, buildPlaces, type MonthData, newCache, parseDay } from './engine'

const cache = new Map<string, Promise<unknown>>()
function load<T>(file: string): Promise<T> {
  let p = cache.get(file)
  if (!p) {
    p = fetch(`./data/${file}.json`).then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`)
      return r.json()
    })
    p.catch(() => cache.delete(file))
    cache.set(file, p)
  }
  return p as Promise<T>
}
// The files never change during a visit, so finished work stays good when another month loads.
const routes = newCache()
let places: Atlas['places'] | null = null
const monthFile = (m: number) => `m${String(m).padStart(2, '0')}`

/** Loads only the calendar months the chosen days need. */
export function useAtlas(days: string[]) {
  const [atlas, setAtlas] = useState<Atlas | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const needed = [...new Set(days.map((d) => parseDay(d).getMonth() + 1))].sort((a, b) => a - b).join()
  useEffect(() => {
    let live = true
    setError(false)
    const run = async () => {
      const meta = await load<{ recent: string }>('meta')
      const months = needed ? needed.split(',').map(Number) : []
      const [airports, intl, recent, ...data] = await Promise.all([
        load<Atlas['airports']>('airports'), load<Atlas['intl']>('intl'),
        load<MonthData>(monthFile(Number(meta.recent.slice(5)))), ...months.map((m) => load<MonthData>(monthFile(m))),
      ])
      if (live) setAtlas({ airports, intl, recent, recentMonth: meta.recent, places: (places ??= buildPlaces(airports)), cache: routes, months: new Map(months.map((m, i) => [m, data[i]])) })
    }
    run().catch(() => live && setError(true))
    return () => { live = false }
  }, [needed, attempt])
  return { atlas, error, retry: () => setAttempt((n) => n + 1) }
}
