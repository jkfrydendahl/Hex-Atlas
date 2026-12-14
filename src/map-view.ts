import { icons, type Campaign } from './campaign'
import { addHex, center, hexBounds, hexKey, hitHex, parseHex, radius, type Grid, type Point } from './hex'

export type Tool = 'reveal' | 'hide' | 'marker' | 'pan' | 'grid' | 'start' | 'party' | 'measure'
type Camera = Point & { scale: number }
type GridDrag = { origin: Point; offset: Point; scale: number }
type MapBounds = { left: number; top: number; right: number; bottom: number }
type CachedPath = { path: Path2D; bounds: MapBounds }
type Overview = { source: ImageBitmap | HTMLCanvasElement; scale: number }
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

function coversView(cached: MapBounds, view: MapBounds) {
  return cached.left <= view.left && cached.top <= view.top &&
    cached.right >= view.right && cached.bottom >= view.bottom &&
    cached.right - cached.left <= 2 * (view.right - view.left) &&
    cached.bottom - cached.top <= 2 * (view.bottom - view.top)
}

export class MapView {
  private ctx: CanvasRenderingContext2D
  private camera: Camera = { x: 0, y: 0, scale: 1 }
  private fitScale = 1
  private width = 0
  private height = 0
  private dpr = 1
  private image?: HTMLImageElement
  private overview?: Overview
  private state?: Campaign
  private revealed = new Set<string>()
  private paths: Partial<Record<'grid' | 'revealed', CachedPath>> = {}
  private frame = 0
  private pointers = new Map<number, Point>()
  private press?: Point
  private gridDrag?: GridDrag
  private draggingParty = false
  private measurement?: [first: string, last?: string]
  private moved = false
  private hover?: string
  private activeTool: Tool = 'reveal'

  constructor(
    private canvas: HTMLCanvasElement,
    private onHex: (key: string) => void,
    private onMarker: (key: string) => void,
    private onGridMove: (offset: Point, finished: boolean) => void,
  ) {
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)
    canvas.addEventListener('pointerdown', event => this.pointerDown(event))
    canvas.addEventListener('pointermove', event => this.pointerMove(event))
    canvas.addEventListener('pointerup', event => this.pointerEnd(event, true))
    canvas.addEventListener('pointercancel', event => this.pointerEnd(event, false))
    canvas.addEventListener('lostpointercapture', event => this.pointerEnd(event, false))
    canvas.addEventListener('pointerleave', () => {
      if (!this.hover) return
      this.hover = undefined
      this.invalidate()
    })
    canvas.addEventListener('wheel', event => {
      event.preventDefault()
      this.zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.045 : 0.0015)), this.local(event))
    }, { passive: false })
  }

  get tool() {
    return this.activeTool
  }

  set tool(tool: Tool) {
    if (this.activeTool === tool) return
    this.activeTool = tool
    this.hover = undefined
    this.draggingParty = false
    this.invalidate()
  }

  setMeasurement(first?: string, last?: string) {
    if (!first && !this.measurement) return
    this.measurement = first ? [first, last] : undefined
    this.invalidate()
  }

  update(state: Campaign, image: HTMLImageElement) {
    if (this.state?.revealed !== state.revealed) {
      this.revealed = new Set(state.revealed)
      delete this.paths.revealed
    }
    const previousGrid = this.state?.grid
    const grid = state.grid
    if (!previousGrid || previousGrid.width !== grid.width || previousGrid.orientation !== grid.orientation ||
        previousGrid.x !== grid.x || previousGrid.y !== grid.y) {
      this.paths = {}
    }
    this.state = state
    if (this.image !== image) {
      this.gridDrag = undefined
      this.draggingParty = false
      this.hover = undefined
      this.paths = {}
      if (typeof ImageBitmap !== 'undefined' && this.overview?.source instanceof ImageBitmap) this.overview.source.close()
      this.overview = undefined
      this.image = image
      this.resize()
      this.fit()
      void this.prepareOverview(image)
    }
    this.invalidate()
  }

  private async prepareOverview(image: HTMLImageElement) {
    const { naturalWidth, naturalHeight } = image
    const scale = Math.min(2560 / Math.max(naturalWidth, naturalHeight), Math.sqrt(4_000_000 / (naturalWidth * naturalHeight)))
    if (scale >= 0.625) return
    const width = Math.max(1, Math.round(naturalWidth * scale))
    const height = Math.max(1, Math.round(naturalHeight * scale))
    let bitmap: ImageBitmap | undefined
    try {
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(image, {
          resizeWidth: width, resizeHeight: height, resizeQuality: 'medium',
        }).catch(() => undefined)
      }
      if (this.image !== image) {
        bitmap?.close()
        return
      }
      if (bitmap?.width === width && bitmap.height === height) {
        this.overview = { source: bitmap, scale }
      } else {
        bitmap?.close()
        const preview = document.createElement('canvas')
        preview.width = width
        preview.height = height
        const ctx = preview.getContext('2d')
        if (!ctx) return
        ctx.drawImage(image, 0, 0, width, height)
        this.overview = { source: preview, scale }
      }
      this.invalidate()
    } catch {
      // The original artwork remains available if the browser cannot allocate an overview.
      bitmap?.close()
    }
  }

  private local(event: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.x, y: event.clientY - rect.y }
  }

  private world(point: Point): Point {
    return { x: (point.x - this.camera.x) / this.camera.scale, y: (point.y - this.camera.y) / this.camera.scale }
  }

  private inImage(point: Point) {
    return this.image && point.x >= 0 && point.x < this.image.naturalWidth &&
      point.y >= 0 && point.y < this.image.naturalHeight
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (!width || !height || (width === this.width && height === this.height && dpr === this.dpr)) return
    const wasFitted = this.camera.scale === this.fitScale
    const previousWidth = this.width
    const previousHeight = this.height
    this.width = width
    this.height = height
    this.dpr = dpr
    this.canvas.width = Math.round(width * this.dpr)
    this.canvas.height = Math.round(height * this.dpr)
    if (wasFitted || !previousWidth || !previousHeight) this.fit()
    else {
      this.camera.x += (width - previousWidth) / 2
      this.camera.y += (height - previousHeight) / 2
      this.fitScale = this.scaleToFit()
    }
    this.invalidate()
  }

  private scaleToFit() {
    if (!this.image) return 1
    return Math.max(0.001, Math.min(
      Math.max(1, this.canvas.clientWidth - 28) / this.image.naturalWidth,
      Math.max(1, this.canvas.clientHeight - 28) / this.image.naturalHeight,
    ))
  }

  fit() {
    if (!this.image) return
    this.fitScale = this.scaleToFit()
    this.camera = {
      x: (this.canvas.clientWidth - this.image.naturalWidth * this.fitScale) / 2,
      y: (this.canvas.clientHeight - this.image.naturalHeight * this.fitScale) / 2,
      scale: this.fitScale,
    }
    this.invalidate()
  }

  zoom(factor: number, anchor = { x: this.width / 2, y: this.height / 2 }, target = anchor) {
    if (!this.image) return
    const point = this.world(anchor)
    const scale = Math.max(this.fitScale / 2, Math.min(Math.max(4, this.fitScale * 5), this.camera.scale * factor))
    this.camera = { x: target.x - point.x * scale, y: target.y - point.y * scale, scale }
    this.invalidate()
  }

  focus(key: string) {
    if (!this.state) return
    const point = this.markerPoint(key, this.state)
    this.camera.x = this.width / 2 - point.x * this.camera.scale
    this.camera.y = this.height / 2 - point.y * this.camera.scale
    this.invalidate()
  }

  private pointerDown(event: PointerEvent) {
    if (event.button !== 0 && event.button !== 1) return
    const point = this.local(event)
    if (!this.pointers.size) {
      this.press = point
      this.moved = event.button === 1
      if (event.button === 0 && this.tool === 'party' && this.state?.party) {
        const pin = this.partyPoint(this.state.party, this.state)
        this.draggingParty = distance(pin, this.world(point)) * this.camera.scale <= 16
      }
      if (event.button === 0 && this.tool === 'grid' && this.state && !this.state.grid.locked) {
        const { x, y } = this.state.grid
        const origin = { x, y }
        this.gridDrag = { origin, offset: origin, scale: this.camera.scale }
      }
    } else {
      this.finishGridDrag()
      if (this.draggingParty) this.invalidate()
      this.draggingParty = false
      this.moved = true
    }
    this.pointers.set(event.pointerId, point)
    this.canvas.setPointerCapture(event.pointerId)
  }

  private pointerMove(event: PointerEvent) {
    const point = this.local(event)
    const previous = this.pointers.get(event.pointerId)
    const previousHover = this.hover
    this.hover = undefined
    if (previous) {
      const other = [...this.pointers.entries()].find(([id]) => id !== event.pointerId)?.[1]
      this.pointers.set(event.pointerId, point)
      if (other) {
        this.zoom(
          distance(point, other) / Math.max(distance(previous, other), 1),
          midpoint(previous, other), midpoint(point, other),
        )
      } else if (this.moved || (this.press && distance(this.press, point) > 7)) {
        if (this.gridDrag) {
          this.moveGrid(point)
        } else if (this.draggingParty) {
          this.hover = this.hexAt(point)
        } else {
          const start = this.moved ? previous : this.press!
          this.camera.x += point.x - start.x
          this.camera.y += point.y - start.y
        }
        this.moved = true
      }
    } else if ((this.state?.grid.locked || this.tool === 'start') && this.tool !== 'pan' && event.pointerType === 'mouse') {
      this.hover = this.hexAt(point)
    }
    if (previous || this.hover !== previousHover) this.invalidate()
  }

  private pointerEnd(event: PointerEvent, tapped: boolean) {
    if (!this.pointers.delete(event.pointerId)) return
    const point = this.local(event)
    if (this.gridDrag) {
      if (tapped && (this.moved || (this.press && distance(this.press, point) > 7))) this.moveGrid(point)
      this.finishGridDrag()
      return
    }
    if (this.draggingParty) {
      this.draggingParty = false
      this.hover = undefined
      const key = this.hexAt(point)
      if (tapped && key) this.onHex(key)
      this.invalidate()
      return
    }
    if (!tapped || this.moved || this.pointers.size || this.tool === 'pan' ||
        !this.state || (this.press && distance(this.press, point) > 7)) return
    if (!this.state.grid.locked && this.tool !== 'start') return
    const position = this.world(point)
    if (!this.inImage(position)) return
    if (this.tool === 'reveal' || this.tool === 'marker') {
      for (const key of Object.keys(this.state.markers)) {
        if (this.revealed.has(key) &&
            distance(this.markerPoint(key, this.state), position) * this.camera.scale <= this.markerSize(this.state)) {
          this.onMarker(key)
          return
        }
      }
    }
    this.onHex(hexKey(hitHex(position, this.state.grid)))
  }

  private hexAt(point: Point) {
    const position = this.world(point)
    return this.state && this.inImage(position) ? hexKey(hitHex(position, this.state.grid)) : undefined
  }

  private moveGrid(point: Point) {
    const drag = this.gridDrag
    if (!drag || !this.press) return
    const offset = {
      x: drag.origin.x + Math.round((point.x - this.press.x) / drag.scale),
      y: drag.origin.y + Math.round((point.y - this.press.y) / drag.scale),
    }
    if (offset.x === drag.offset.x && offset.y === drag.offset.y) return
    drag.offset = offset
    this.onGridMove(offset, false)
  }

  private finishGridDrag() {
    const drag = this.gridDrag
    this.gridDrag = undefined
    if (drag && (drag.offset.x !== drag.origin.x || drag.offset.y !== drag.origin.y)) {
      this.onGridMove(drag.offset, true)
    }
  }

  private markerPoint(key: string, state: Campaign): Point {
    const point = center(parseHex(key), state.grid)
    if (!this.image) return point
    return {
      x: Math.max(0, Math.min(this.image.naturalWidth, point.x)),
      y: Math.max(0, Math.min(this.image.naturalHeight, point.y)),
    }
  }

  private markerSize(state: Campaign) {
    return Math.max(5, Math.min(15, state.grid.width * this.camera.scale * 0.34))
  }

  private partyPoint(key: string, state: Campaign): Point {
    const point = this.markerPoint(key, state)
    if (state.markers[key] && this.revealed.has(key)) {
      const gap = (this.markerSize(state) + 10) / this.camera.scale
      point.y += point.y < gap ? gap : -gap
    }
    return point
  }

  private drawParty(key: string, state: Campaign) {
    const { ctx } = this
    const { x, y } = this.partyPoint(key, state)
    const size = 10 / this.camera.scale
    ctx.beginPath()
    ctx.moveTo(x, y - size)
    ctx.lineTo(x + size * 0.8, y)
    ctx.lineTo(x, y + size)
    ctx.lineTo(x - size * 0.8, y)
    ctx.closePath()
    ctx.fillStyle = '#17645d'
    ctx.fill()
    ctx.strokeStyle = '#fff2d6'
    ctx.lineWidth = 2 / this.camera.scale
    ctx.stroke()
  }

  private drawMeasurement(state: Campaign) {
    if (this.tool !== 'measure' || !this.measurement) return
    const [first, last] = this.measurement
    const from = this.markerPoint(first, state)
    const target = last ?? this.hover
    const to = target ? this.markerPoint(target, state) : undefined
    const { ctx } = this
    const unit = 1 / this.camera.scale
    if (to) {
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      ctx.lineWidth = 4 * unit
      ctx.strokeStyle = '#fff2d6'
      ctx.stroke()
      ctx.lineWidth = 2 * unit
      ctx.strokeStyle = '#17645d'
      ctx.stroke()
    }
    for (const point of to ? [from, to] : [from]) {
      ctx.beginPath()
      ctx.arc(point.x, point.y, 4 * unit, 0, Math.PI * 2)
      ctx.fillStyle = '#17645d'
      ctx.fill()
      ctx.lineWidth = 1.5 * unit
      ctx.strokeStyle = '#fff2d6'
      ctx.stroke()
    }
  }

  private invalidate() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.draw()
    })
  }

  private hexPath(kind: 'grid' | 'revealed', grid: Grid, view: MapBounds, width: number, height: number) {
    const cached = this.paths[kind]
    if (cached && coversView(cached.bounds, view)) return cached.path

    // Keep a little extra geometry so small pans can reuse the same path.
    const size = radius(grid)
    const marginX = (view.right - view.left) / 4
    const marginY = (view.bottom - view.top) / 4
    const bounds = {
      left: Math.max(-size, view.left - marginX),
      right: Math.min(width + size, view.right + marginX),
      top: Math.max(-size, view.top - marginY),
      bottom: Math.min(height + size, view.bottom + marginY),
    }
    const path = new Path2D()
    const add = (point: Point) => {
      if (point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom) {
        addHex(path, point, grid)
      }
    }
    if (kind === 'revealed') {
      for (const key of this.revealed) add(center(parseHex(key), grid))
    } else {
      const { minQ, maxQ, minR, maxR } = hexBounds(
        { x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }, grid,
      )
      for (let r = minR; r <= maxR; r += 1) {
        for (let q = minQ; q <= maxQ; q += 1) add(center({ q, r }, grid))
      }
    }
    this.paths[kind] = { path, bounds }
    return path
  }

  private draw() {
    const { ctx, image, state, camera, dpr } = this
    if (!image || !state) return
    const { naturalWidth: width, naturalHeight: height } = image
    const { grid } = state
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)
    ctx.save()
    ctx.translate(camera.x, camera.y)
    ctx.scale(camera.scale, camera.scale)
    ctx.beginPath()
    ctx.rect(0, 0, width, height)
    ctx.clip()

    const size = radius(grid)
    const topLeft = this.world({ x: 0, y: 0 })
    const bottomRight = this.world({ x: this.width, y: this.height })
    const visible = {
      left: Math.max(0, topLeft.x) - size,
      top: Math.max(0, topLeft.y) - size,
      right: Math.min(width, bottomRight.x) + size,
      bottom: Math.min(height, bottomRight.y) + size,
    }

    if (visible.left > visible.right || visible.top > visible.bottom) {
      ctx.restore()
      return
    }

    const source = this.overview && camera.scale * dpr <= this.overview.scale ? this.overview.source : image
    if (grid.locked) {
      ctx.fillStyle = '#c7ae8d'
      ctx.fillRect(0, 0, width, height)
      if (this.revealed.size) {
        ctx.save()
        ctx.clip(this.hexPath('revealed', grid, visible, width, height))
        ctx.drawImage(source, 0, 0, width, height)
        ctx.restore()
      }
    } else {
      ctx.drawImage(source, 0, 0, width, height)
    }

    if (grid.width * camera.scale >= 9) {
      ctx.lineWidth = 1.2 / camera.scale
      ctx.strokeStyle = grid.locked ? 'rgba(54,37,24,.66)' : 'rgba(22,25,24,.36)'
      ctx.stroke(this.hexPath('grid', grid, visible, width, height))
    }

    if (this.hover && this.tool !== 'pan' && (grid.locked || this.tool === 'start')) {
      const outline = new Path2D()
      addHex(outline, center(parseHex(this.hover), grid), grid)
      ctx.fillStyle = 'rgba(244,208,129,.20)'
      ctx.fill(outline)
      ctx.strokeStyle = !grid.locked || this.revealed.has(this.hover) ? '#f3d795' : '#553a25'
      ctx.lineWidth = 1.5 / camera.scale
      ctx.stroke(outline)
    }

    for (const [key, marker] of Object.entries(state.markers)) {
      if (!this.revealed.has(key)) continue
      const { x, y } = this.markerPoint(key, state)
      const markerRadius = this.markerSize(state) / camera.scale
      ctx.beginPath()
      ctx.arc(x, y, markerRadius, 0, Math.PI * 2)
      ctx.fillStyle = '#e9c780'
      ctx.fill()
      ctx.strokeStyle = '#152022'
      ctx.lineWidth = 1.5 / camera.scale
      ctx.stroke()
      ctx.fillStyle = '#152022'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = `bold ${markerRadius * 1.2}px system-ui`
      ctx.fillText(icons[marker.icon][0], x, y)
    }
    this.drawMeasurement(state)
    const party = this.draggingParty ? this.hover ?? state.party : state.party
    if (party) this.drawParty(party, state)
    ctx.restore()
  }
}
