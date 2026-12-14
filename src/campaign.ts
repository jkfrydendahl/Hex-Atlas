import type { Grid } from './hex'

export const icons = {
  landmark: ['◆', 'Landmark'],
  ruins: ['⛩', 'Ruins'],
  camp: ['⛺', 'Camp'],
  settlement: ['⌂', 'Settlement'],
  danger: ['⚠', 'Danger'],
  treasure: ['✦', 'Treasure'],
} as const

export type Icon = keyof typeof icons
export type Marker = { name: string; icon: Icon; notes: string }
export type Campaign = {
  name: string
  grid: Grid
  revealed: string[]
  markers: Record<string, Marker>
  party?: string
}
export type Save = { state: Campaign; image: Blob; revision: string }
export const maxImageBytes = 64 * 1024 * 1024

let opened: Promise<IDBDatabase> | undefined

function database() {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hex-atlas', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('campaign')
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        opened = undefined
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
  return opened
}

export async function readSave(): Promise<Save | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const store = db.transaction('campaign').objectStore('campaign')
    const request = store.get('state')
    const imageRequest = store.get('image')
    store.transaction.oncomplete = () => {
      const saved = request.result
      resolve(saved && imageRequest.result ? { ...saved, image: imageRequest.result } : undefined)
    }
    store.transaction.onabort = () => reject(store.transaction.error)
  })
}

export class SaveConflict extends Error {}

export async function writeSave(
  state: Campaign, revision: string, previous: string | undefined, image?: Blob,
): Promise<void> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('campaign', 'readwrite')
    const store = tx.objectStore('campaign')
    const check = store.get('state')
    let conflict = false
    check.onsuccess = () => {
      if (check.result?.revision !== previous) {
        conflict = true
        tx.abort()
        return
      }
      store.put({ state, revision }, 'state')
      if (image) store.put(image, 'image')
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(conflict ? new SaveConflict() : tx.error)
  })
}

export function decodeImage(image: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(image)
  return new Promise((resolve, reject) => {
    const element = new Image()
    element.onload = () => {
      URL.revokeObjectURL(url)
      resolve(element)
    }
    element.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('This image could not be opened.'))
    }
    element.src = url
  })
}

export async function mapImage(file: Blob) {
  if (file.size > maxImageBytes) throw new Error('Choose a map image under 64 MB.')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  let type: string
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => header[i] === value)) {
    type = 'image/png'
  } else if (header[0] === 255 && header[1] === 216 && header[2] === 255) {
    type = 'image/jpeg'
  } else if (
    String.fromCharCode(...header.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...header.slice(8, 12)) === 'WEBP'
  ) {
    type = 'image/webp'
  } else {
    throw new Error('Choose a PNG, JPEG, or WebP map.')
  }
  return file.slice(0, file.size, type)
}

function asDataUrl(blob: Blob): Promise<string> {
  const reader = new FileReader()
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function exportBackup(state: Campaign, image: Blob) {
  const backup = new Blob([JSON.stringify({ version: 1, state, image: await asDataUrl(image) })], {
    type: 'application/json',
  })
  const link = document.createElement('a')
  link.download = `${state.name.replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 60) || 'campaign'}.hexatlas`
  link.href = URL.createObjectURL(backup)
  document.body.append(link)
  link.click()
  link.remove()
  const url = link.href
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^-?(0|[1-9]\d{0,6}),-?(0|[1-9]\d{0,6})$/.test(key)
}

function campaign(value: unknown): Campaign {
  if (!object(value) || typeof value.name !== 'string' || value.name.length > 200 ||
      !object(value.grid) || !Array.isArray(value.revealed) || !object(value.markers)) {
    throw new Error('The campaign data in this backup is invalid.')
  }
  const { width, x, y, orientation, locked } = value.grid
  if (!finiteNumber(width) || width < 4 || width > 100_000 ||
      !finiteNumber(x) || !finiteNumber(y) || Math.abs(x) > 100_000 || Math.abs(y) > 100_000 ||
      (orientation !== 'pointy' && orientation !== 'flat') || typeof locked !== 'boolean') {
    throw new Error('The grid in this backup is invalid.')
  }
  if (!value.revealed.every(validKey)) throw new Error('The hexes in this backup are invalid.')
  const markers: Record<string, Marker> = {}
  for (const [key, marker] of Object.entries(value.markers)) {
    if (!validKey(key) || !object(marker) || typeof marker.name !== 'string' ||
        marker.name.length > 80 || typeof marker.notes !== 'string' || marker.notes.length > 4000 ||
        typeof marker.icon !== 'string' || !Object.hasOwn(icons, marker.icon)) {
      throw new Error('A location in this backup is invalid.')
    }
    markers[key] = { name: marker.name, notes: marker.notes, icon: marker.icon as Icon }
  }
  if (!locked && (value.revealed.length || Object.keys(markers).length)) {
    throw new Error('This backup contains exploration data for an unlocked grid.')
  }
  const party = value.party
  if (party !== undefined && (!validKey(party) || (locked && !value.revealed.includes(party)))) {
    throw new Error('The party position in this backup is invalid.')
  }
  return { name: value.name, grid: { width, x, y, orientation, locked }, revealed: [...new Set<string>(value.revealed)], markers, party }
}

export async function importBackup(file: File) {
  if (file.size > 96 * 1024 * 1024) throw new Error('This backup is too large to open.')
  let backup: unknown
  try {
    backup = JSON.parse(await file.text())
  } catch {
    throw new Error('Choose a valid Hex Atlas backup.')
  }
  if (!object(backup) || backup.version !== 1 || typeof backup.image !== 'string' ||
      !/^data:image\/(png|jpeg|webp);base64,/.test(backup.image)) {
    throw new Error('Choose a valid Hex Atlas backup.')
  }
  const state = campaign(backup.state)
  const response = await fetch(backup.image)
  const image = await mapImage(await response.blob())
  return { state, image }
}
