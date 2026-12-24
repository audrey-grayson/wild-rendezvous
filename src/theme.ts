import type { Category, Confidence, Kind } from './engine'

export const HOME_LETTERS = 'ABCDEF'

/** Gold always means nonstop, coral always means a stop, pink always means two bookings, lilac always means unpublished days. */
export const KINDS: Record<Kind, { label: string; color: string; dash?: string }> = {
  nonstop: { label: 'Nonstop', color: '#ffc83d' },
  onestop: { label: '1 stop', color: '#ff8a66', dash: '7 5' },
  separate: { label: '2 flights, booked separately', color: '#ff6fb5', dash: '10 4 2 4' },
  intl: { label: 'International, days unconfirmed', color: '#cbb2ff', dash: '1.5 5' },
}

export const CATEGORIES: Record<Category, { color: string; label: (homes: number, returns: boolean) => string }> = {
  gold: { color: '#ffc83d', label: (n, back) => (n > 1 ? 'Everyone nonstop' : 'Nonstop') + (back ? ', both ways' : '') },
  shared: { color: '#ff8a66', label: (n) => (n > 1 ? 'Everyone, with a stop' : 'One stop') },
  separate: { color: '#ff6fb5', label: (n) => (n > 1 ? 'Everyone, with separate bookings' : 'Two separate bookings') },
  unsure: { color: '#cbb2ff', label: (n) => (n > 1 ? 'Everyone, if the days line up' : 'International, days unconfirmed') },
  some: { color: '#7fd0ee', label: () => 'Some of you' },
  solo: { color: '#a9c9b6', label: () => 'Only one of you' },
}

export const CONFIDENCES: Record<Confidence, { label: string; odds: string }> = {
  solid: { label: 'Solid', odds: 'about 85%' },
  maybe: { label: 'Maybe', odds: 'about 45%' },
  long: { label: 'Long shot', odds: 'about 30%' },
}

/** Marker shapes centred on 0,0 so categories don't rely on colour alone. */
export const SHAPES: Record<Category, string> = {
  gold: 'M0-9 2.6-3.2 9-2.6 4.2 1.7 5.6 8 0 4.7-5.6 8-4.2 1.7-9-2.6-2.6-3.2Z',
  shared: 'M0-7.5 8 6.5H2.2L0 2.2-2.2 6.5H-8Z',
  separate: 'M-7-7.5H7L-7 7.5H7Z',
  unsure: 'M0-8 7 0 0 8-7 0Z',
  some: 'M-5.5 0a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0Z',
  solo: 'M-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0Z',
}

/** Frontier's published 2027 GoWild peak days (extra charge, not blackouts). */
const PEAK_2027: Record<number, (number | [number, number])[]> = {
  1: [[1, 3], [14, 15], 18], 2: [[11, 12], 15], 3: [[12, 14], [19, 21], [26, 29]], 4: [[2, 4]], 5: [[27, 28], 31],
  7: [[1, 5]], 9: [[2, 3], 6], 10: [[7, 8], 11], 11: [[23, 24], [27, 29]], 12: [[18, 24], [26, 31]],
}
export function isPeak(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return y === 2027 && (PEAK_2027[m] ?? []).some((r) => (Array.isArray(r) ? d >= r[0] && d <= r[1] : d === r))
}

export const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')}${m < 720 ? 'a' : 'p'}`
export const duration = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
