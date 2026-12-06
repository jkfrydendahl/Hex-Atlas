import './style.css'
import {
  decodeImage, exportBackup, icons, importBackup, mapImage, readSave, SaveConflict, writeSave,
  type Campaign, type Icon,
} from './campaign'
import { makeDemo } from './demo'
import type { Point } from './hex'
import { MapView, type Tool } from './map-view'

function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

const canvas = element<HTMLCanvasElement>('map')
const stage = element('stage')
const status = element('save-status')
const upload = element<HTMLButtonElement>('upload')
const backupButton = element<HTMLButtonElement>('backup')
const restore = element<HTMLButtonElement>('restore')
const demo = element<HTMLButtonElement>('demo')
const imageInput = element<HTMLInputElement>('image-file')
const backupInput = element<HTMLInputElement>('backup-file')
const fields = element<HTMLFieldSetElement>('grid')
const size = element<HTMLInputElement>('size')
const exactSize = element<HTMLInputElement>('exact-size')
const sizeDown = element<HTMLButtonElement>('size-down')
const sizeUp = element<HTMLButtonElement>('size-up')
const orientation = element<HTMLSelectElement>('orientation')
const offsetX = element<HTMLInputElement>('offset-x')
const offsetY = element<HTMLInputElement>('offset-y')
const undo = element<HTMLButtonElement>('undo')
const dialog = element<HTMLDialogElement>('marker-dialog')
const markerForm = element<HTMLFormElement>('marker-form')
const markerName = element<HTMLInputElement>('marker-name')
const markerIcon = element<HTMLSelectElement>('marker-icon')
const markerNotes = element<HTMLTextAreaElement>('marker-notes')
const deleteMarker = element<HTMLButtonElement>('delete-marker')
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-tool][type=button]')]
const zoomButtons = ['zoom-out', 'zoom-in', 'fit'].map(id => element<HTMLButtonElement>(id))

let state: Campaign | undefined
let image: HTMLImageElement | undefined
let imageBlob: Blob | undefined
let savedImage: Blob | undefined
let revision: string | undefined
let writeQueue = Promise.resolve()
let pendingSaves = 0
let conflicted = false
let busy = true
let markerKey: string | undefined
const history: Campaign[] = []
const view = new MapView(canvas, useHex, openMarker, moveGrid)

function announce(message: string, error = false) {
  status.textContent = message
  status.dataset.error = String(error)
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function save() {
  const snapshot = state
  const blob = imageBlob
  if (!snapshot || !blob || conflicted) return
  const next = Array.from(crypto.getRandomValues(new Uint32Array(4)), word => word.toString(16)).join('-')
  pendingSaves += 1
  announce('Saving…')
  writeQueue = writeQueue.then(async () => {
    try {
      if (conflicted) return
      await writeSave(snapshot, next, revision, savedImage === blob ? undefined : blob)
      revision = next
      savedImage = blob
      if (pendingSaves === 1) announce('Saved on this device')
    } catch (error) {
      conflicted = error instanceof SaveConflict
      announce(conflicted ? 'Another tab saved changes. Export a backup before reloading.' :
        'Could not save on this device. Export a backup to keep your progress.', true)
    } finally {
      pendingSaves -= 1
    }
  })
}

function commit(next: Campaign, remember = false) {
  if (state && remember) {
    history.push(state)
    if (history.length > 100) history.shift()
  }
  state = next
  render()
  save()
}

function setTool(tool: Tool) {
  view.tool = tool
  stage.dataset.tool = tool
  renderTools()
}

function renderTools() {
  const locked = Boolean(state?.grid.locked)
  for (const button of toolButtons) {
    const tool = button.dataset.tool
    if (tool === 'grid') button.hidden = !state || locked
    button.disabled = !state || (locked ? tool === 'grid' : tool !== 'pan' && tool !== 'grid')
    button.setAttribute('aria-pressed', String(button.dataset.tool === view.tool))
  }
  const hints: Record<Tool, string> = {
    reveal: 'Tap a hex to reveal it. Drag to pan.',
    hide: 'Tap a revealed hex to cover it. Drag to pan.',
    marker: 'Tap a revealed hex to add or edit a location.',
    pan: 'Drag to pan. Pinch or scroll to zoom.',
    grid: 'Drag to move the grid. Pinch or scroll to zoom.',
  }
  element('map-hint').textContent = state && !locked && view.tool !== 'grid'
    ? 'Choose Move grid to align the hexes.'
    : hints[view.tool]
}

function renderLocations(current: Campaign) {
  const list = element('locations')
  const visible = new Set(current.revealed)
  const locations = Object.entries(current.markers).filter(([key]) => visible.has(key))
  element('location-empty').hidden = locations.length > 0
  element('location-count').textContent = locations.length ? String(locations.length) : ''
  list.replaceChildren(...locations.map(([key, marker]) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    const icon = document.createElement('span')
    const name = document.createElement('span')
    icon.className = 'location-icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = icons[marker.icon][0]
    name.textContent = marker.name
    button.type = 'button'
    button.append(icon, name)
    button.onclick = () => {
      view.focus(key)
      openMarker(key)
    }
    item.append(button)
    return item
  }))
}

function renderFiles() {
  upload.disabled = busy
  restore.disabled = busy
  demo.disabled = busy
  backupButton.disabled = busy || !state
}

function updateSizeButtons() {
  sizeDown.disabled = size.valueAsNumber <= Number(size.min)
  sizeUp.disabled = size.valueAsNumber >= Number(size.max)
}

function render() {
  renderFiles()
  renderTools()
  if (!state || !image) return
  canvas.hidden = false
  element('welcome').hidden = true
  element('map-title').textContent = state.name
  zoomButtons.forEach(button => { button.disabled = false })
  undo.disabled = !history.length
  const grid = state.grid
  fields.disabled = grid.locked
  fields.hidden = grid.locked
  element('grid-locked').hidden = !grid.locked
  element('locked-summary').textContent = `${grid.width} px · ${grid.orientation === 'flat' ? 'Flat top' : 'Pointed top'}`
  element('hex-count').textContent = `${state.revealed.length.toLocaleString()} revealed`
  size.max = exactSize.max = String(Math.max(28, Math.round(image.naturalWidth / 2), grid.width))
  size.min = exactSize.min = String(Math.min(14, grid.width))
  size.value = String(grid.width)
  exactSize.value = size.value
  updateSizeButtons()
  orientation.value = grid.orientation
  offsetX.value = String(grid.x)
  offsetY.value = String(grid.y)
  renderLocations(state)
  view.update(state, image)
}

async function replaceCampaign(next: Campaign, blob: Blob, decoded: HTMLImageElement) {
  if (state && !window.confirm('Replace the current campaign on this device? Export a backup first if you want to keep it.')) return
  history.length = 0
  imageBlob = blob
  image = decoded
  setTool(next.grid.locked ? 'reveal' : 'pan')
  commit(next)
}

async function loadMap(file: Blob, name: string) {
  const blob = await mapImage(file)
  const decoded = await decodeImage(blob)
  const next: Campaign = {
    name: name.replace(/\.[^.]+$/, '').trim().slice(0, 200) || 'Campaign map',
    grid: { width: Math.max(14, Math.round(decoded.naturalWidth / 24)), x: 0, y: 0, orientation: 'pointy', locked: false },
    revealed: [],
    markers: {},
  }
  await replaceCampaign(next, blob, decoded)
}

async function fileAction(action: () => Promise<void>) {
  if (busy) return
  busy = true
  renderFiles()
  try {
    await action()
  } catch (error) {
    announce(errorMessage(error, 'Could not open this file.'), true)
  } finally {
    busy = false
    renderFiles()
  }
}

function useHex(key: string) {
  if (!state?.grid.locked) return
  const visible = state.revealed.includes(key)
  if (view.tool === 'marker') {
    if (visible) openMarker(key)
    else element('map-hint').textContent = 'Reveal this hex before marking a location.'
  } else if (view.tool === 'reveal' && !visible) {
    commit({ ...state, revealed: [...state.revealed, key] }, true)
  } else if (view.tool === 'hide' && visible) {
    commit({ ...state, revealed: state.revealed.filter(hex => hex !== key) }, true)
  }
}

function openMarker(key: string) {
  if (!state?.revealed.includes(key) || dialog.open) return
  const marker = state.markers[key]
  markerKey = key
  element('marker-heading').textContent = marker ? 'Edit location' : 'Add location'
  markerName.value = marker?.name ?? ''
  markerName.setCustomValidity('')
  markerIcon.value = marker?.icon ?? 'landmark'
  markerNotes.value = marker?.notes ?? ''
  deleteMarker.hidden = !marker
  dialog.showModal()
  markerName.focus()
}

for (const [key, [icon, label]] of Object.entries(icons)) {
  markerIcon.add(new Option(`${icon} ${label}`, key))
}
markerName.oninput = () => markerName.setCustomValidity('')
markerForm.onsubmit = event => {
  event.preventDefault()
  if (!state || !markerKey) return
  const name = markerName.value.trim()
  if (!name) {
    markerName.setCustomValidity('Enter a location name.')
    markerName.reportValidity()
    return
  }
  const markers = {
    ...state.markers,
    [markerKey]: { name, icon: markerIcon.value as Icon, notes: markerNotes.value.trim() },
  }
  dialog.close()
  commit({ ...state, markers }, true)
}
deleteMarker.onclick = () => {
  if (!state || !markerKey) return
  const markers = { ...state.markers }
  delete markers[markerKey]
  dialog.close()
  commit({ ...state, markers }, true)
}
element('cancel-marker').onclick = () => dialog.close()

upload.onclick = () => imageInput.click()
restore.onclick = () => backupInput.click()
imageInput.onchange = () => {
  const file = imageInput.files?.[0]
  imageInput.value = ''
  if (file) void fileAction(() => loadMap(file, file.name))
}
backupInput.onchange = () => {
  const file = backupInput.files?.[0]
  backupInput.value = ''
  if (file) void fileAction(async () => {
    const saved = await importBackup(file)
    const decoded = await decodeImage(saved.image)
    await replaceCampaign(saved.state, saved.image, decoded)
  })
}
backupButton.onclick = () => {
  const snapshot = state
  const blob = imageBlob
  if (snapshot && blob) void fileAction(() => exportBackup(snapshot, blob))
}
demo.onclick = () => {
  void fileAction(async () => loadMap(await makeDemo(), 'The Alder Coast'))
}

toolButtons.forEach(button => {
  button.onclick = () => setTool(button.dataset.tool as Tool)
})
element('fit').onclick = () => view.fit()
element('zoom-out').onclick = () => view.zoom(0.8)
element('zoom-in').onclick = () => view.zoom(1.25)
undo.onclick = () => {
  const previous = history.pop()
  if (previous) commit(previous)
}

offsetX.min = offsetY.min = '-100000'
offsetX.max = offsetY.max = '100000'
function gridInputs() {
  if (!state || state.grid.locked) return
  const offset = (input: HTMLInputElement, fallback: number) =>
    Number.isFinite(input.valueAsNumber) ? Math.max(-100000, Math.min(100000, input.valueAsNumber)) : fallback
  return {
    ...state.grid,
    width: size.valueAsNumber,
    orientation: orientation.value === 'flat' ? 'flat' as const : 'pointy' as const,
    x: offset(offsetX, state.grid.x),
    y: offset(offsetY, state.grid.y),
  }
}

function moveGrid(offset: Point, finished: boolean) {
  if (!state || !image || state.grid.locked) return
  offsetX.value = String(offset.x)
  offsetY.value = String(offset.y)
  const grid = gridInputs()
  if (!grid) return
  offsetX.value = String(grid.x)
  offsetY.value = String(grid.y)
  const next = { ...state, grid }
  if (finished) commit(next)
  else view.update(next, image)
}

function previewGridSize() {
  const grid = gridInputs()
  if (!state || !image || !grid) return
  updateSizeButtons()
  view.update({ ...state, grid }, image)
}

function saveGridInputs() {
  const grid = gridInputs()
  if (state && grid) commit({ ...state, grid })
}

size.oninput = () => {
  exactSize.value = size.value
  previewGridSize()
}
exactSize.oninput = () => {
  if (!exactSize.validity.valid || !Number.isFinite(exactSize.valueAsNumber)) return
  size.value = exactSize.value
  previewGridSize()
}
exactSize.onkeydown = event => {
  if (event.key === 'Enter') exactSize.blur()
}
fields.onchange = event => {
  if (event.target === exactSize && Number.isFinite(exactSize.valueAsNumber)) {
    size.value = exactSize.value
  }
  saveGridInputs()
}
sizeDown.onclick = () => {
  size.stepDown()
  saveGridInputs()
}
sizeUp.onclick = () => {
  size.stepUp()
  saveGridInputs()
}
element('lock').onclick = () => {
  const grid = gridInputs()
  if (!state || !grid) return
  commit({ ...state, grid: { ...grid, locked: true } })
  setTool('reveal')
}
element('adjust').onclick = () => {
  if (!state) return
  if ((state.revealed.length || Object.keys(state.markers).length) &&
      !window.confirm('Adjusting the grid clears revealed hexes and locations. Export a backup first if you want to keep them.')) return
  history.length = 0
  setTool('pan')
  commit({ ...state, grid: { ...state.grid, locked: false }, revealed: [], markers: {} })
}

window.addEventListener('keydown', event => {
  if (dialog.open || !(event.target instanceof HTMLElement) ||
      event.target.matches('input, textarea, select, [contenteditable]')) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !undo.disabled) {
    event.preventDefault()
    undo.click()
  }
})

async function initialize() {
  try {
    const saved = await readSave()
    if (saved) {
      savedImage = imageBlob = saved.image
      revision = saved.revision
      image = await decodeImage(saved.image)
      state = saved.state
      setTool(state.grid.locked ? 'reveal' : 'pan')
    }
    announce(saved ? 'Saved on this device' : 'Campaigns save on this device')
  } catch (error) {
    announce(errorMessage(error, 'Could not open the local save.'), true)
  } finally {
    busy = false
    render()
  }
}

void initialize()
