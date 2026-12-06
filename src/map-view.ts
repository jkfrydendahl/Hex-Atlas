import { icons, type Campaign } from './campaign'
import { addHex, center, hexBounds, hexKey, hitHex, parseHex, radius, type Point } from './hex'

export type Tool = 'reveal' | 'hide' | 'marker' | 'pan' | 'grid'
type Camera = Point & { scale: number }
type GridDrag = { origin: Point; offset: Point; scale: number }
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export class MapView {
  private ctx: CanvasRenderingContext2D
  private camera: Camera = { x: 0, y: 0, scale: 1 }
  private fitScale = 1
  private width = 0
  private height = 0
  private dpr = 1
  private image?: HTMLImageElement
  private state?: Campaign
  private revealed = new Set<string>()
  private frame = 0
  private pointers = new Map<number, Point>()
  private press?: Point
  private gridDrag?: GridDrag
  private moved = false
  private hover?: string
  tool: Tool = 'reveal'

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
      this.hover = undefined
      this.invalidate()
    })
    canvas.addEventListener('wheel', event => {
      event.preventDefault()
      this.zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.045 : 0.0015)), this.local(event))
    }, { passive: false })
  }

  update(state: Campaign, image: HTMLImageElement) {
    if (this.state?.revealed !== state.revealed) this.revealed = new Set(state.revealed)
    this.state = state
    if (this.image !== image) {
      this.gridDrag = undefined
      this.image = image
      this.resize()
      this.fit()
    }
    this.invalidate()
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
      if (event.button === 0 && this.tool === 'grid' && this.state && !this.state.grid.locked) {
        const { x, y } = this.state.grid
        const origin = { x, y }
        this.gridDrag = { origin, offset: origin, scale: this.camera.scale }
      }
    } else {
      this.finishGridDrag()
      this.moved = true
    }
    this.pointers.set(event.pointerId, point)
    this.canvas.setPointerCapture(event.pointerId)
  }

  private pointerMove(event: PointerEvent) {
    const point = this.local(event)
    const previous = this.pointers.get(event.pointerId)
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
        } else {
          const start = this.moved ? previous : this.press!
          this.camera.x += point.x - start.x
          this.camera.y += point.y - start.y
        }
        this.moved = true
      }
    } else if (this.state?.grid.locked && this.tool !== 'pan' && event.pointerType === 'mouse') {
      const position = this.world(point)
      if (this.inImage(position)) this.hover = hexKey(hitHex(position, this.state.grid))
    }
    this.invalidate()
  }

  private pointerEnd(event: PointerEvent, tapped: boolean) {
    if (!this.pointers.delete(event.pointerId)) return
    const point = this.local(event)
    if (this.gridDrag) {
      if (tapped && (this.moved || (this.press && distance(this.press, point) > 7))) this.moveGrid(point)
      this.finishGridDrag()
      return
    }
    if (!tapped || this.moved || this.pointers.size || this.tool === 'pan' ||
        !this.state?.grid.locked || (this.press && distance(this.press, point) > 7)) return
    const position = this.world(point)
    if (!this.inImage(position)) return
    if (this.tool !== 'hide') {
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

  private invalidate() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.draw()
    })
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
    const left = Math.max(0, topLeft.x) - size
    const top = Math.max(0, topLeft.y) - size
    const right = Math.min(width, bottomRight.x) + size
    const bottom = Math.min(height, bottomRight.y) + size

    if (left > right || top > bottom) {
      ctx.restore()
      return
    }

    if (grid.locked) {
      ctx.fillStyle = '#c7ae8d'
      ctx.fillRect(0, 0, width, height)
      if (this.revealed.size) {
        const revealedPath = new Path2D()
        for (const key of this.revealed) {
          const point = center(parseHex(key), grid)
          if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) {
            addHex(revealedPath, point, grid)
          }
        }
        ctx.save()
        ctx.clip(revealedPath)
        ctx.drawImage(image, 0, 0)
        ctx.restore()
      }
    } else {
      ctx.drawImage(image, 0, 0)
    }

    if (grid.width * camera.scale >= 9) {
      const path = new Path2D()
      const bounds = hexBounds({ x: left, y: top }, { x: right, y: bottom }, grid)
      for (let r = bounds.minR; r <= bounds.maxR; r += 1) {
        for (let q = bounds.minQ; q <= bounds.maxQ; q += 1) {
          const point = center({ q, r }, grid)
          if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) addHex(path, point, grid)
        }
      }
      ctx.lineWidth = 1.2 / camera.scale
      ctx.strokeStyle = grid.locked ? 'rgba(54,37,24,.66)' : 'rgba(22,25,24,.36)'
      ctx.stroke(path)
    }

    if (this.hover && this.tool !== 'pan' && grid.locked) {
      const outline = new Path2D()
      addHex(outline, center(parseHex(this.hover), grid), grid)
      ctx.fillStyle = 'rgba(244,208,129,.20)'
      ctx.fill(outline)
      ctx.strokeStyle = this.revealed.has(this.hover) ? '#f3d795' : '#553a25'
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
    ctx.restore()
  }
}
