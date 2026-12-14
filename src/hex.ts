export type Point = { x: number; y: number }
export type Hex = { q: number; r: number }
export type Grid = {
  width: number
  x: number
  y: number
  orientation: 'pointy' | 'flat'
  locked: boolean
}

const root3 = Math.sqrt(3)

export function hexKey(hex: Hex): string {
  return `${hex.q},${hex.r}`
}

export function parseHex(key: string): Hex {
  const [q, r] = key.split(',').map(Number)
  return { q, r }
}

export function hexDistance(a: Hex, b: Hex): number {
  const q = a.q - b.q
  const r = a.r - b.r
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r))
}

export function radius(grid: Grid): number {
  return grid.width / (grid.orientation === 'flat' ? 2 : root3)
}

export function center(hex: Hex, grid: Grid): Point {
  const size = radius(grid)
  const { q, r } = hex
  if (grid.orientation === 'flat') {
    return { x: grid.x + size * 1.5 * q, y: grid.y + size * root3 * (r + q / 2) }
  }
  return { x: grid.x + size * root3 * (q + r / 2), y: grid.y + size * 1.5 * r }
}

function fractionalHex(point: Point, grid: Grid): Hex {
  const size = radius(grid)
  const x = (point.x - grid.x) / size
  const y = (point.y - grid.y) / size
  if (grid.orientation === 'flat') {
    return { q: 2 * x / 3, r: y / root3 - x / 3 }
  }
  return { q: x / root3 - y / 3, r: 2 * y / 3 }
}

export function hitHex(point: Point, grid: Grid): Hex {
  const { q, r } = fractionalHex(point, grid)
  const s = -q - r
  let roundedQ = Math.round(q)
  let roundedR = Math.round(r)
  const roundedS = Math.round(s)
  const qError = Math.abs(q - roundedQ)
  const rError = Math.abs(r - roundedR)
  const sError = Math.abs(s - roundedS)
  if (qError > rError && qError > sError) {
    roundedQ = -roundedR - roundedS
  } else if (rError > sError) {
    roundedR = -roundedQ - roundedS
  }
  return { q: roundedQ, r: roundedR }
}

export function hexBounds(topLeft: Point, bottomRight: Point, grid: Grid) {
  const corners = [
    topLeft, bottomRight,
    { x: topLeft.x, y: bottomRight.y },
    { x: bottomRight.x, y: topLeft.y },
  ].map(point => fractionalHex(point, grid))
  return {
    minQ: Math.floor(Math.min(...corners.map(hex => hex.q))),
    maxQ: Math.ceil(Math.max(...corners.map(hex => hex.q))),
    minR: Math.floor(Math.min(...corners.map(hex => hex.r))),
    maxR: Math.ceil(Math.max(...corners.map(hex => hex.r))),
  }
}

export function addHex(path: Path2D, point: Point, grid: Grid) {
  const size = radius(grid)
  const start = grid.orientation === 'flat' ? 0 : -Math.PI / 6
  path.moveTo(point.x + size * Math.cos(start), point.y + size * Math.sin(start))
  for (let side = 1; side < 6; side += 1) {
    const angle = start + side * Math.PI / 3
    path.lineTo(point.x + size * Math.cos(angle), point.y + size * Math.sin(angle))
  }
  path.closePath()
}
