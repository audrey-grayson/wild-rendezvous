import { geoConicEqualArea, geoPath } from 'd3-geo'
import { forceCollide, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom'
import { memo, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  /** Lets the sidebar highlight a place without re-rendering the whole page. */
  hoverFrom: RefObject<((id: string | null) => void) | null>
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

/** Projected outlines as flat x,y lists, so moving the map never has to project them again. */
interface Outline { points: Float32Array; box: [number, number, number, number]; closed: boolean }

function outlines(shape: GeoJSON.FeatureCollection | GeoJSON.MultiLineString, project: ReturnType<typeof projection>): Outline[] {
  const out: Outline[] = []
  let line: number[] = []
  const finish = (closed: boolean) => {
    if (line.length > 2) {
      const box: Outline['box'] = [Infinity, Infinity, -Infinity, -Infinity]
      for (let i = 0; i < line.length; i += 2) {
        box[0] = Math.min(box[0], line[i]); box[1] = Math.min(box[1], line[i + 1])
        box[2] = Math.max(box[2], line[i]); box[3] = Math.max(box[3], line[i + 1])
      }
      out.push({ points: Float32Array.from(line), box, closed })
    }
    line = []
  }
  geoPath(project, {
    beginPath() {}, arc() {},
    moveTo(x: number, y: number) { finish(false); line = [x, y] },
    lineTo(x: number, y: number) { line.push(x, y) },
    closePath() { finish(true) },
  } as unknown as CanvasRenderingContext2D)(shape)
  finish(false)
  return out
}

/** Screen path for one zoom level: skips outlines out of view and detail finer than `detail` pixels. */
function trace(lines: Outline[], { x, y, k }: ZoomTransform, width: number, height: number, detail: number) {
  const path = new Path2D()
  const edge = 24 // half the widest coastline stroke, and a little more
  for (const { points, box, closed } of lines) {
    if (box[2] * k + x < -edge || box[0] * k + x > width + edge || box[3] * k + y < -edge || box[1] * k + y > height + edge) continue
    let px = points[0] * k + x, py = points[1] * k + y
    path.moveTo(px, py)
    for (let i = 2; i < points.length; i += 2) {
      const nx = points[i] * k + x, ny = points[i + 1] * k + y
      if (i < points.length - 2 && Math.abs(nx - px) < detail && Math.abs(ny - py) < detail) continue
      path.lineTo((px = nx), (py = ny))
    }
    if (closed) path.closePath()
  }
  return path
}

type Paint = (c: CanvasRenderingContext2D, view: ZoomTransform, width: number, height: number) => void

/**
 * A drawing a bit larger than the view. Moving the map slides or scales it, which costs nothing;
 * it's repainted only once the map rests, or when its edge or its scaling would show.
 */
class Sheet {
  private drawn: ZoomTransform | null = null
  private canvas: HTMLCanvasElement
  private paint: Paint
  private stretch: number
  constructor(canvas: HTMLCanvasElement, paint: Paint, stretch: number) { this.canvas = canvas; this.paint = paint; this.stretch = stretch }
  show(v: ZoomTransform, width: number, height: number, resting: boolean) {
    const [mx, my] = margins(width, height)
    if (this.drawn) {
      const s = v.k / this.drawn.k, tx = v.x - this.drawn.x * s, ty = v.y - this.drawn.y * s
      const covers = tx <= mx * s && ty <= my * s && tx + (width + mx) * s >= width && ty + (height + my) * s >= height
      if (covers && s <= this.stretch && s >= 1 / this.stretch && !(resting && this.drawn !== v)) {
        this.canvas.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`
        return
      }
    }
    const c = this.canvas.getContext('2d')
    if (!c) return
    const dpr = pixelRatio()
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, width + 2 * mx, height + 2 * my)
    this.paint(c, zoomIdentity.translate(v.x + mx, v.y + my).scale(v.k), width + 2 * mx, height + 2 * my)
    this.drawn = v
    this.canvas.style.transform = ''
  }
}
const margins = (width: number, height: number): Point => [Math.round(width * 0.25), Math.round(height * 0.25)]
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2)

function paintLand(c: CanvasRenderingContext2D, land: Outline[], borders: Outline[], view: ZoomTransform, width: number, height: number) {
  c.lineJoin = 'round'
  // The wide glow around the coast hides fine detail, so it can use a much simpler outline.
  const glow = trace(land, view, width, height, 3)
  c.strokeStyle = '#134954'; c.lineWidth = 36; c.stroke(glow)
  c.strokeStyle = '#17525d'; c.lineWidth = 16; c.stroke(glow)
  const shape = trace(land, view, width, height, 0.7)
  c.translate(3 * view.k, 5 * view.k)
  c.fillStyle = '#0a2e37'; c.fill(shape)
  c.translate(-3 * view.k, -5 * view.k)
  c.fillStyle = '#2a6b5e'; c.fill(shape)
  c.strokeStyle = '#3f8170'; c.lineWidth = 1; c.stroke(trace(borders, view, width, height, 0.7))
}

function projection(width: number, height: number, places: Atlas['places']) {
  const points = [...places.values()].map((p) => [p.lon, p.lat])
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

interface Route { from: Point; to: Point; color: string; dash: number[]; width: number; opacity: number }

/** Curved routes, drawing only the stretch of each that's in view: far-off dashes are slow to draw. */
function paintRoutes(c: CanvasRenderingContext2D, routes: Route[], view: ZoomTransform, width: number, height: number) {
  c.lineCap = 'round'
  const STEPS = 32
  for (const r of routes) {
    const [x1, y1] = view.apply(r.from), [x2, y2] = view.apply(r.to)
    const dx = x2 - x1, dy = y2 - y1, bend = dx >= 0 ? 0.16 : -0.16
    const cx = (x1 + x2) / 2 + dy * bend, cy = (y1 + y2) / 2 - dx * bend
    let first = -1, last = -1, length = 0, skipped = 0, px = x1, py = y1
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, u = 1 - t
      const x = u * u * x1 + 2 * u * t * cx + t * t * x2, y = u * u * y1 + 2 * u * t * cy + t * t * y2
      const before = length
      length += Math.hypot(x - px, y - py)
      px = x; py = y
      if (x < 0 || y < 0 || x > width || y > height) continue
      if (first < 0) { first = Math.max(0, i - 1); skipped = i ? before : 0 }
      last = Math.min(STEPS, i + 1)
    }
    if (first < 0) continue
    const a = first / STEPS, b = last / STEPS
    const on = (s: number, t: number): Point => {
      const p = (1 - s) * (1 - t), q = (1 - s) * t + s * (1 - t), w = s * t
      return [p * x1 + q * cx + w * x2, p * y1 + q * cy + w * y2]
    }
    c.strokeStyle = r.color; c.lineWidth = r.width; c.globalAlpha = r.opacity
    c.setLineDash(r.dash); c.lineDashOffset = skipped
    c.beginPath()
    c.moveTo(...on(a, a))
    c.quadraticCurveTo(...on(a, b), ...on(b, b))
    c.stroke()
  }
  c.globalAlpha = 1
  c.setLineDash([])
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

export default memo(function MapView({ atlas, homes, destinations, layout, selected, onSelect, hoverFrom }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])
  const landCanvas = useRef<HTMLCanvasElement>(null)
  const routeCanvas = useRef<HTMLCanvasElement>(null)
  const landSheet = useRef<Sheet | null>(null)
  const routeSheet = useRef<Sheet | null>(null)
  const scene = useRef<SVGGElement>(null)
  // The live view moves the drawing directly. React only hears about it when labels need another look.
  const view = useRef<ZoomTransform>(zoomIdentity)
  const [settled, setSettled] = useState<ZoomTransform>(zoomIdentity)
  const [hover, setHover] = useState<string | null>(null)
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
    const z = zoom<SVGSVGElement, unknown>().scaleExtent([1, 9])
      .on('zoom', (e) => {
        view.current = e.transform
        moveNow.current(false)
        setSettled((old) => (Math.abs(Math.log(e.transform.k / old.k)) > 0.25 ? e.transform : old))
      })
      .on('end', (e) => { moveNow.current(true); setSettled(e.transform) })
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

  useEffect(() => { hoverFrom.current = setHover; return () => { hoverFrom.current = null } }, [hoverFrom])

  const places = atlas.places
  const project = useMemo(() => projection(width || 800, height || 600, places), [width, height, places])
  const land = useMemo(() => (shapes ? { land: outlines(shapes.land, project), borders: outlines(shapes.borders, project) } : null), [shapes, project])
  const onMap = mix < 1
  const move = useCallback((resting: boolean) => {
    const v = view.current
    scene.current?.setAttribute('transform', v.toString())
    svg.current?.style.setProperty('--unzoom', String(1 / v.k))
    landSheet.current?.show(v, width, height, resting)
    routeSheet.current?.show(v, width, height, resting)
  }, [width, height])
  const moveNow = useRef(move)
  useLayoutEffect(() => { moveNow.current = move; move(true) }, [move])
  useLayoutEffect(() => {
    landSheet.current = land && onMap && landCanvas.current
      ? new Sheet(landCanvas.current, (c, v, w, h) => paintLand(c, land.land, land.borders, v, w, h), 2) : null
    landSheet.current?.show(view.current, width, height, true)
  }, [land, onMap, width, height])

  const edges = useMemo(() => edgesFor(atlas, destinations), [atlas, destinations])
  const geo = useMemo<Positions>(() => new Map([...places.values()].map((p) => [p.id, project([p.lon, p.lat]) as Point])), [places, project])
  // Settling the graph is slow, so skip it until someone opens that view.
  const wantGraph = layout === 'graph' || mix > 0
  const graph = useMemo<Positions>(() => {
    if (!wantGraph) return new Map()
    const pos = graphPositions(homes, destinations, width || 800, height || 600)
    // Connection hubs hidden by the filters still need a spot: near the middle, along the rim.
    const loose = [...new Set(edges.flatMap((e) => [e.a, e.b]))].filter((id) => !pos.has(id))
    loose.forEach((id, i) => { const a = (i / loose.length) * 2 * Math.PI; pos.set(id, [width / 2 + Math.cos(a) * width * 0.2, height / 2 + Math.sin(a) * height * 0.42]) })
    return pos
  }, [wantGraph, homes, destinations, width, height, edges])

  // Positions before zooming. The scene group applies the live view on top.
  const at = (id: string): Point => {
    const g = geo.get(id)!, r = graph.get(id) ?? g
    return [g[0] + (r[0] - g[0]) * mix, g[1] + (r[1] - g[1]) * mix]
  }
  const pin = (id: string) => { const [x, y] = at(id); return { transform: `translate(${x}px, ${y}px) scale(var(--unzoom))` } }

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
    const on = (id: string) => settled.apply(at(id))
    const placed: [number, number, number, number][] = []
    const show = new Map<string, 'start' | 'end'>()
    const tryPlace = (id: string, text: string, force: boolean, gap = 11, char = 7.2) => {
      const [x, y] = on(id)
      // Places just out of view get labels too, ready for when the map is dragged.
      const inView = x > 0 && x < width
      if (!force && (x < -width || y < -height || x > width * 2 || y > height * 2)) return
      const w = text.length * char + 6
      for (const side of (inView && x + w + 14 > width ? ['end', 'start'] : ['start', 'end']) as ('start' | 'end')[]) {
        const l = side === 'start' ? x + gap : x - gap - w
        const b: [number, number, number, number] = [l, y - 9, l + w, y + 9]
        if (force || ((!inView || (b[0] > 0 && b[2] < width)) && !placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]))) {
          placed.push(b)
          show.set(id, side)
          return
        }
      }
    }
    for (const h of homes) { const [x, y] = on(h); placed.push([x - 13, y - 13, x + 13, y + 13]) }
    for (const h of homes) tryPlace(h, atlas.places.get(h)!.city, h === focus, 18, 8.6)
    if (focusDest && !homes.includes(focusDest.place.id)) tryPlace(focusDest.place.id, focusDest.place.city, true)
    for (const id of stops) if (litStops.has(id)) tryPlace(id, atlas.places.get(id)!.city, true)
    for (const d of visible) { const [x, y] = on(d.place.id); placed.push([x - 7, y - 7, x + 7, y + 7]) }
    for (const d of visible) if (d.place.id !== focus) tryPlace(d.place.id, d.place.city, false)
    return show
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destinations, homes, settled, mix, width, height, focus, geo, graph])

  const routes: Route[] = drawn.map((e) => {
    const on = lit?.has(e.key)
    return { from: at(e.a), to: at(e.b), color: KINDS[e.kind].color, dash: KINDS[e.kind].dash?.split(' ').map(Number) ?? [], width: on ? 3 : 1.5, opacity: lit ? (on ? 1 : unlit(e)) : 0.6 }
  })
  const look = JSON.stringify(routes)
  useLayoutEffect(() => {
    if (!routeCanvas.current) return
    routeSheet.current = new Sheet(routeCanvas.current, (c, v, w, h) => paintRoutes(c, routes, v, w, h), 1.2)
    routeSheet.current.show(view.current, width, height, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, width, height])

  const [mx, my] = margins(width, height)
  const sheet = {
    width: Math.round((width + 2 * mx) * pixelRatio()), height: Math.round((height + 2 * my) * pixelRatio()), 'aria-hidden': true,
    style: { left: -mx, top: -my, width: width + 2 * mx, height: height + 2 * my, transformOrigin: `${mx}px ${my}px` },
  }
  const hubs = new Set(incoming.flatMap((e) => [e.a, e.b]))

  return (
    <div className="map" ref={box}>
      <canvas ref={landCanvas} {...sheet} style={{ ...sheet.style, opacity: 1 - mix, display: onMap ? undefined : 'none' }} />
      <canvas ref={routeCanvas} {...sheet} />
      <svg ref={svg} width={width} height={height} role="group" aria-label={layout === 'map' ? 'Flight map' : 'Flight graph'} onClick={() => onSelect(null)}>
        <g ref={scene}>
        {stops.map((id) => {
          const side = labels.get(id)
          return (
            <g key={id} style={pin(id)} opacity={lit && !litStops.has(id) ? 0.2 : 1} className="stop">
              <circle r="4" />
              {side && <text x={side === 'start' ? 11 : -11} y="4.5" textAnchor={side} className="label">{atlas.places.get(id)!.city}</text>}
            </g>
          )
        })}
        {[...visible].reverse().map((d) => {
          const dim = focus && !focusHome && focus !== d.place.id && !hubs.has(d.place.id)
          const side = labels.get(d.place.id)
          return (
            <g key={d.place.id} className="dest" style={pin(d.place.id)} opacity={dim ? 0.35 : 1}
              onMouseEnter={() => setHover(d.place.id)} onMouseLeave={() => setHover(null)}
              onClick={(e) => { e.stopPropagation(); onSelect(d.place.id) }}>
              <circle r="15" fill="transparent" />
              <path d={SHAPES[d.category]} fill={CATEGORIES[d.category].color} className={focus === d.place.id ? 'marker picked' : 'marker'} />
              {side && <text x={side === 'start' ? 12 : -12} y="4.5" textAnchor={side} className={d.category === 'gold' ? 'label strong' : 'label'}>{d.place.city}</text>}
            </g>
          )
        })}
        {homes.map((h, i) => {
          const side = labels.get(h)
          const dest = destinations.find((d) => d.place.id === h)
          return (
            <g key={h} className="dest" style={pin(h)} onMouseEnter={() => setHover(h)} onMouseLeave={() => setHover(null)}
              onClick={(e) => { e.stopPropagation(); if (dest) onSelect(h) }}>
              <circle r="13" className={focus === h ? 'home-pin picked-home' : 'home-pin'} />
              <text className="home-letter" textAnchor="middle" y="5">{HOME_LETTERS[i]}</text>
              {dest && <path d={SHAPES[dest.category]} fill={CATEGORIES[dest.category].color} className="home-mark" transform="translate(11 -12)" />}
              {side && <text className="label home-name" textAnchor={side} x={side === 'start' ? 18 : -18} y="5">{atlas.places.get(h)!.city}</text>}
            </g>
          )
        })}
        </g>
      </svg>
      <div className="zoom">
        <button onClick={() => zoomBy(1.7)} aria-label="Zoom in">+</button>
        <button onClick={() => zoomBy(1 / 1.7)} aria-label="Zoom out">−</button>
        <button onClick={resetView} className="fit">Fit</button>
      </div>
    </div>
  )
})
