import { geoConicEqualArea, geoPath } from 'd3-geo'
import { forceCollide, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { feature, mesh } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import landUrl from 'world-atlas/countries-50m.json?url'
import statesUrl from 'us-atlas/states-10m.json?url'
import type { Atlas, Destination, Kind } from './engine'
import { CATEGORIES, HOME_LETTERS, KINDS, SHAPES } from './theme'

type Point = [number, number]
type Positions = Map<string, Point>
export type Layout = 'map' | 'graph'

interface Props {
  atlas: Atlas
  homes: string[]
  destinations: Destination[]
  layout: Layout
  selected: string | null
  onSelect: (id: string | null) => void
  /** The place under the pointer, here or in the sidebar list. */
  hover: string | null
  onHover: (id: string | null) => void
}

type Topo = Topology<Record<string, GeometryCollection>>
interface Shapes { land: GeoJSON.FeatureCollection; borders: GeoJSON.MultiLineString }

function useShapes() {
  const [shapes, setShapes] = useState<Shapes | null>(null)
  useEffect(() => {
    Promise.all([landUrl, statesUrl].map((u) => fetch(u).then((r) => r.json() as Promise<Topo>)))
      .then(([world, us]) => {
        const all = feature(world, world.objects.countries)
        const near = new Set(['840', '124', '484', '320', '084', '222', '340', '558', '188', '591', '192', '388', '332', '214', '630', '044', '170', '862', '796', '136', '850', '092', '659', '028', '212', '662', '052', '308', '670', '780', '533', '531', '534', '663', '660', '500'])
        setShapes({
          land: { type: 'FeatureCollection', features: all.features.filter((f) => near.has(String(f.id))) },
          borders: mesh(us, us.objects.states, (a, b) => a !== b),
        })
      })
      .catch(() => {}) // flights still draw without the coastline
  }, [])
  return shapes
}

const Land = memo(function Land({ shapes, width, height, project }: { shapes: Shapes | null; width: number; height: number; project: ReturnType<typeof projection> }) {
  const paths = useMemo(() => {
    if (!shapes) return null
    const path = geoPath(project)
    return { land: path(shapes.land) ?? '', borders: path(shapes.borders) ?? '' }
  }, [shapes, project])
  if (!paths) return <rect width={width} height={height} fill="none" />
  return (
    <>
      <path d={paths.land} className="coast-3" />
      <path d={paths.land} className="coast-2" />
      <path d={paths.land} className="land-shadow" transform="translate(3 5)" />
      <path d={paths.land} className="land" />
      <path d={paths.borders} className="borders" />
    </>
  )
})

function projection(width: number, height: number, atlas: Atlas) {
  const points = [...atlas.places.values()].map((p) => [p.lon, p.lat])
  const pad = Math.min(48, width * 0.07)
  return geoConicEqualArea().parallels([18, 45]).rotate([94, 0])
    .fitExtent([[pad, pad], [width - pad, height - pad]], { type: 'MultiPoint', coordinates: points })
}

/** Homes sit on a ring; places gather between the homes that can reach them. */
function graphPositions(homes: string[], destinations: Destination[], width: number, height: number): Positions {
  // On phones the view buttons span the top, so keep the graph below them.
  const top = width < 700 ? 84 : 0, bottom = width < 700 ? 34 : 0
  const cx = width / 2, cy = top + (height - top - bottom) / 2
  const rx = width * 0.37, ry = width < 700 ? (height - top - bottom) / 2 : height * 0.37
  const out: Positions = new Map()
  homes.forEach((h, i) => {
    const a = homes.length === 1 ? 0 : -Math.PI / 2 + (i * 2 * Math.PI) / homes.length + (homes.length === 2 ? Math.PI / 2 : 0)
    out.set(h, homes.length === 1 ? [cx, cy] : [cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
  })
  interface N extends SimulationNodeDatum { id: string; tx: number; ty: number; r: number }
  const free = destinations.filter((d) => !out.has(d.place.id))
  const nodes: N[] = free.map((d, i) => {
    const angle = i * 2.39996
    let tx = cx, ty = cy
    if (homes.length === 1) {
      const ring = d.category === 'gold' ? 0.45 : d.category === 'shared' ? 0.8 : d.category === 'separate' ? 1 : 1.15
      tx += Math.cos(angle) * rx * ring
      ty += Math.sin(angle) * ry * ring
    } else if (d.category === 'some' || d.category === 'solo') {
      const near = homes.filter((_, k) => d.days.get(d.bestDay)!.trips[k]).map((h) => out.get(h)!)
      const push = d.category === 'solo' ? 1.12 : 1
      tx += (near.reduce((s, p) => s + p[0], 0) / near.length - cx) * push
      ty += (near.reduce((s, p) => s + p[1], 0) / near.length - cy) * push
    }
    return { id: d.place.id, tx, ty, r: d.category === 'gold' ? 30 : d.category === 'solo' ? 13 : 24, x: tx + Math.cos(angle) * 20, y: ty + Math.sin(angle) * 20 }
  })
  const fixed: N[] = homes.map((h) => { const [x, y] = out.get(h)!; return { id: h, tx: x, ty: y, r: 34, x, y, fx: x, fy: y } })
  const spread = Math.min(1, Math.sqrt((width * height) / (nodes.length * 3800 + 1)))
  forceSimulation([...nodes, ...fixed]).stop()
    .force('x', forceX<N>((n) => n.tx).strength(0.06)).force('y', forceY<N>((n) => n.ty).strength(0.09))
    .force('hit', forceCollide<N>((n) => n.r * spread).iterations(3)).tick(220)
  for (const n of nodes) out.set(n.id, [Math.max(20, Math.min(width - 20, n.x!)), Math.max(top || 24, Math.min(height - 24, n.y!))])
  return out
}

function arc([x1, y1]: Point, [x2, y2]: Point) {
  const dx = x2 - x1, dy = y2 - y1
  const bend = dx >= 0 ? 0.16 : -0.16
  return `M${x1} ${y1}Q${(x1 + x2) / 2 + dy * bend} ${(y1 + y2) / 2 - dx * bend} ${x2} ${y2}`
}

interface Edge { a: string; b: string; kind: Kind; key: string }
const EDGE_ORDER: Kind[] = ['intl', 'separate', 'onestop', 'nonstop']

function edgesFor(atlas: Atlas, destinations: Destination[]): Edge[] {
  const edges = new Map<string, Edge>()
  const metro = (code: string) => atlas.airports[code][3]
  for (const d of destinations)
    for (const trips of d.days.get(d.bestDay)!.trips) {
      if (!Array.isArray(trips)) continue
      for (const leg of trips[0].legs) {
        const kind: Kind = leg.perWeek !== undefined ? 'intl' : trips[0].legs.length === 1 ? 'nonstop' : trips[0].kind === 'separate' ? 'separate' : 'onestop'
        const a = metro(leg.from), b = metro(leg.to), key = `${a}-${b}`
        const old = edges.get(key)
        if (!old || EDGE_ORDER.indexOf(kind) > EDGE_ORDER.indexOf(old.kind)) edges.set(key, { a, b, kind, key })
      }
    }
  return [...edges.values()].sort((x, y) => EDGE_ORDER.indexOf(x.kind) - EDGE_ORDER.indexOf(y.kind))
}

export default function MapView({ atlas, homes, destinations, layout, selected, onSelect, hover, onHover }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])
  const [view, setView] = useState(zoomIdentity)
  const [mix, setMix] = useState(layout === 'graph' ? 1 : 0)
  const mixNow = useRef(mix)
  const shapes = useShapes()
  const [width, height] = size

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize([Math.round(e.contentRect.width), Math.round(e.contentRect.height)]))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = select(svg.current!)
    const z = zoom<SVGSVGElement, unknown>().scaleExtent([1, 9]).on('zoom', (e) => setView(e.transform))
    zoomer.current = z
    el.call(z)
    return () => { el.on('.zoom', null) }
  }, [])
  useEffect(() => { zoomer.current?.translateExtent([[-width * 0.2, -height * 0.2], [width * 1.2, height * 1.2]]).extent([[0, 0], [width, height]]) }, [width, height])

  const resetView = () => { if (svg.current && zoomer.current) select(svg.current).transition().duration(300).call(zoomer.current.transform, zoomIdentity) }
  const zoomBy = (k: number) => { if (svg.current && zoomer.current) select(svg.current).transition().duration(200).call(zoomer.current.scaleBy, k) }

  useEffect(() => {
    const target = layout === 'graph' ? 1 : 0
    if (mixNow.current === target) return
    resetView()
    const set = (v: number) => { mixNow.current = v; setMix(v) }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return set(target)
    const from = mixNow.current, start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - start) / 650))
      set(t === 1 ? target : from + (target - from) * (1 - (1 - t) ** 3))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    // Finish even where the browser throttles animation frames.
    const done = setTimeout(() => { cancelAnimationFrame(frame); set(target) }, 800)
    return () => { cancelAnimationFrame(frame); clearTimeout(done) }
  }, [layout])

  const project = useMemo(() => projection(width || 800, height || 600, atlas), [width, height, atlas])
  const edges = useMemo(() => edgesFor(atlas, destinations), [atlas, destinations])
  const geo = useMemo<Positions>(() => new Map([...atlas.places.values()].map((p) => [p.id, project([p.lon, p.lat]) as Point])), [atlas, project])
  const graph = useMemo(() => {
    const pos = graphPositions(homes, destinations, width || 800, height || 600)
    // Connection hubs hidden by the filters still need a spot: near the middle, along the rim.
    const loose = [...new Set(edges.flatMap((e) => [e.a, e.b]))].filter((id) => !pos.has(id))
    loose.forEach((id, i) => { const a = (i / loose.length) * 2 * Math.PI; pos.set(id, [width / 2 + Math.cos(a) * width * 0.2, height / 2 + Math.sin(a) * height * 0.42]) })
    return pos
  }, [homes, destinations, width, height, edges])

  const at = (id: string): Point => {
    const g = geo.get(id)!, r = graph.get(id) ?? g
    return view.apply([g[0] + (r[0] - g[0]) * mix, g[1] + (r[1] - g[1]) * mix])
  }

  // A hovered place can vanish when the filters change, so check it's still here.
  const here = (id: string | null) => id !== null && (homes.includes(id) || destinations.some((d) => d.place.id === id))
  const focus = here(hover) ? hover : here(selected) ? selected : null
  const focusHome = focus !== null && homes.includes(focus) && focus !== selected
  const focusDest = focus !== null ? destinations.find((d) => d.place.id === focus) : undefined
  // A focused place lights up everyone's way in, origins included. Hovering an origin also
  // keeps the places its own traveler can go in view, more faintly.
  const incoming = useMemo(() => (focusDest ? edgesFor(atlas, [focusDest]) : []), [atlas, focusDest])
  const lit = useMemo(() => (focus === null ? null
    : new Set((incoming.length || !focusHome ? incoming : edges.filter((e) => e.a === focus)).map((e) => e.key))), [focus, focusHome, incoming, edges])
  // It shows its own trips even when a leg is drawn as something else overall.
  const drawn = lit && incoming.length ? [...edges.filter((e) => !lit.has(e.key)), ...incoming] : edges
  const unlit = (e: Edge) => (focusHome && e.a === focus ? 0.4 : 0.06)

  const visible = destinations.filter((d) => !homes.includes(d.place.id))
  // Connection cities that aren't results themselves still need a dot, and a name when their route is lit.
  const known = new Set([...homes, ...visible.map((d) => d.place.id)])
  const stops = [...new Set(drawn.flatMap((e) => [e.a, e.b]))].filter((id) => !known.has(id))
  const litStops = new Set(drawn.filter((e) => lit?.has(e.key)).flatMap((e) => [e.a, e.b]))
  const labels = useMemo(() => {
    const placed: [number, number, number, number][] = []
    const show = new Map<string, 'start' | 'end'>()
    const tryPlace = (id: string, text: string, force: boolean, gap = 11, char = 7.2) => {
      const [x, y] = at(id)
      if (!force && (x < 0 || y < 0 || x > width || y > height)) return
      const w = text.length * char + 6
      for (const side of (x + w + 14 > width ? ['end', 'start'] : ['start', 'end']) as ('start' | 'end')[]) {
        const l = side === 'start' ? x + gap : x - gap - w
        const b: [number, number, number, number] = [l, y - 9, l + w, y + 9]
        if (force || (b[0] > 0 && b[2] < width && !placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]))) {
          placed.push(b)
          show.set(id, side)
          return
        }
      }
    }
    for (const h of homes) { const [x, y] = at(h); placed.push([x - 13, y - 13, x + 13, y + 13]) }
    for (const h of homes) tryPlace(h, atlas.places.get(h)!.city, h === focus, 18, 8.6)
    if (focusDest && !homes.includes(focusDest.place.id)) tryPlace(focusDest.place.id, focusDest.place.city, true)
    for (const id of stops) if (litStops.has(id)) tryPlace(id, atlas.places.get(id)!.city, true)
    for (const d of visible) { const [x, y] = at(d.place.id); placed.push([x - 7, y - 7, x + 7, y + 7]) }
    for (const d of visible) if (d.place.id !== focus) tryPlace(d.place.id, d.place.city, false)
    return show
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destinations, homes, view, mix, width, height, focus, geo, graph])

  const hubs = new Set(incoming.flatMap((e) => [e.a, e.b]))

  return (
    <div className="map" ref={box}>
      <svg ref={svg} width={width} height={height} role="group" aria-label={layout === 'map' ? 'Flight map' : 'Flight graph'} onClick={() => onSelect(null)}>
        <g transform={view.toString()} style={{ opacity: 1 - mix, display: mix === 1 ? 'none' : undefined }}>
          <Land shapes={shapes} width={width} height={height} project={project} />
        </g>
        <g fill="none" strokeLinecap="round">
          {drawn.map((e) => {
            const on = lit?.has(e.key)
            const base = 0.6
            return <path key={e.key} d={arc(at(e.a), at(e.b))} stroke={KINDS[e.kind].color} strokeDasharray={KINDS[e.kind].dash}
              strokeWidth={on ? 3 : 1.5} opacity={lit ? (on ? 1 : unlit(e)) : base} />
          })}
        </g>
        {stops.map((id) => {
          const [x, y] = at(id)
          const side = labels.get(id)
          return (
            <g key={id} transform={`translate(${x} ${y})`} opacity={lit && !litStops.has(id) ? 0.2 : 1} className="stop">
              <circle r="4" />
              {side && <text x={side === 'start' ? 11 : -11} y="4.5" textAnchor={side} className="label">{atlas.places.get(id)!.city}</text>}
            </g>
          )
        })}
        {[...visible].reverse().map((d) => {
          const [x, y] = at(d.place.id)
          const dim = focus && !focusHome && focus !== d.place.id && !hubs.has(d.place.id)
          const side = labels.get(d.place.id)
          return (
            <g key={d.place.id} className="dest" transform={`translate(${x} ${y})`} opacity={dim ? 0.35 : 1}
              onMouseEnter={() => onHover(d.place.id)} onMouseLeave={() => onHover(null)}
              onClick={(e) => { e.stopPropagation(); onSelect(d.place.id) }}>
              <circle r="15" fill="transparent" />
              <path d={SHAPES[d.category]} fill={CATEGORIES[d.category].color} className={focus === d.place.id ? 'marker picked' : 'marker'} />
              {side && <text x={side === 'start' ? 12 : -12} y="4.5" textAnchor={side} className={d.category === 'gold' ? 'label strong' : 'label'}>{d.place.city}</text>}
            </g>
          )
        })}
        {homes.map((h, i) => {
          const [x, y] = at(h)
          const side = labels.get(h)
          const dest = destinations.find((d) => d.place.id === h)
          return (
            <g key={h} className="dest" transform={`translate(${x} ${y})`} onMouseEnter={() => onHover(h)} onMouseLeave={() => onHover(null)}
              onClick={(e) => { e.stopPropagation(); if (dest) onSelect(h) }}>
              <circle r="13" className={focus === h ? 'home-pin picked-home' : 'home-pin'} />
              <text className="home-letter" textAnchor="middle" y="5">{HOME_LETTERS[i]}</text>
              {dest && <path d={SHAPES[dest.category]} fill={CATEGORIES[dest.category].color} className="home-mark" transform="translate(11 -12)" />}
              {side && <text className="label home-name" textAnchor={side} x={side === 'start' ? 18 : -18} y="5">{atlas.places.get(h)!.city}</text>}
            </g>
          )
        })}
      </svg>
      <div className="zoom">
        <button onClick={() => zoomBy(1.7)} aria-label="Zoom in">+</button>
        <button onClick={() => zoomBy(1 / 1.7)} aria-label="Zoom out">−</button>
        <button onClick={resetView} className="fit">Fit</button>
      </div>
    </div>
  )
}
