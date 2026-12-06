export async function makeDemo(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 800
  const ctx = canvas.getContext('2d')!
  const island = new Path2D(
    'M270 187 306 162 382 164 423 139 483 144 530 106 586 115 620 149 681 155 733 192 ' +
    '786 192 811 229 868 258 872 290 908 310 947 355 945 407 916 441 886 452 857 437 ' +
    '809 476 785 518 750 521 714 566 663 580 627 623 586 632 569 679 515 685 476 661 ' +
    '459 608 416 589 386 550 396 509 347 456 347 414 303 384 299 345 272 319 238 321 ' +
    '199 283 212 245 253 226Z M952 464 994 445 1012 467 1015 512 977 536 959 522 935 495Z ' +
    'M239 402 265 388 291 417 277 445 253 450 227 433Z',
  )
  ctx.fillStyle = '#829f99'
  ctx.fillRect(0, 0, 1200, 800)
  ctx.strokeStyle = '#abbbb0'
  ctx.lineWidth = 1.2
  for (let y = 30; y < 800; y += 37) {
    for (let x = (y % 2) * 31; x < 1200; x += 62) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 13, y - 5, x + 24, y)
      ctx.stroke()
    }
  }
  ctx.strokeStyle = '#b2bd9c'
  ctx.lineWidth = 23
  ctx.lineJoin = 'round'
  ctx.stroke(island)
  const land = ctx.createLinearGradient(380, 260, 850, 620)
  land.addColorStop(0, '#d4bc83')
  land.addColorStop(0.5, '#aeb47b')
  land.addColorStop(1, '#d1bc8e')
  ctx.fillStyle = land
  ctx.fill(island)

  let seed = 1342
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  ctx.save()
  ctx.clip(island)
  for (let i = 0; i < 7200; i += 1) {
    const x = random() * 1200
    const y = random() * 800
    ctx.fillStyle = i % 2 ? '#f5e1a624' : '#34352820'
    ctx.fillRect(x, y, random() * 8 + 1, 1)
  }
  const river = new Path2D('M572 274C565 345 605 370 563 424S494 487 498 541 471 571 435 582 M696 365Q616 361 563 424')
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#627f73'
  ctx.lineWidth = 9
  ctx.stroke(river)
  ctx.strokeStyle = '#aac2ac'
  ctx.lineWidth = 4
  ctx.stroke(river)
  for (let i = 0; i < 85; i += 1) {
    const x = 660 + (random() - 0.5) * 215
    const y = 437 + (random() - 0.5) * 175
    ctx.fillStyle = '#426756'
    ctx.beginPath()
    ctx.moveTo(x, y - 8)
    ctx.lineTo(x + 5, y + 3)
    ctx.lineTo(x - 5, y + 3)
    ctx.fill()
    ctx.fillStyle = '#5c6048'
    ctx.fillRect(x - 0.8, y + 3, 1.6, 4)
  }
  for (const [x, y, size] of [[462, 275, 46], [505, 237, 42], [541, 268, 55], [580, 226, 60], [611, 266, 39], [668, 269, 48], [715, 294, 42]]) {
    ctx.fillStyle = '#756f55'
    ctx.beginPath()
    ctx.moveTo(x - size / 2, y)
    ctx.lineTo(x, y - size)
    ctx.lineTo(x + size / 1.5, y)
    ctx.fill()
    ctx.fillStyle = '#e8d9ae'
    ctx.beginPath()
    ctx.moveTo(x, y - size)
    ctx.lineTo(x + size / 3, y - size / 2)
    ctx.lineTo(x + size / 12, y - size / 1.7)
    ctx.lineTo(x - size / 8, y - size / 2)
    ctx.fill()
  }
  ctx.restore()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#53695e'
  ctx.stroke(island)
  ctx.strokeRect(17, 17, 1166, 766)
  ctx.fillStyle = '#344b43'
  ctx.textAlign = 'center'
  ctx.font = '32px Georgia'
  ctx.fillText('The Alder Coast', 600, 755)
  ctx.font = 'italic 23px Georgia'
  ctx.fillText('Greywater Reach', 963, 652)
  ctx.fillText('Morrow Hills', 544, 181)
  ctx.fillText('Alderwood', 670, 524)
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The sample map could not be opened.')), 'image/png')
  })
}
