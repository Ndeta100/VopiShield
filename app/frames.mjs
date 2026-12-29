export function box(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  }
}
export function fit(w, h) {
  const scale = Math.min(1280 / w, 720 / h)
  return [(1280 - w * scale) / 2, (720 - h * scale) / 2, w * scale, h * scale]
}
export function cover(ctx) {
  ctx.fillStyle = '#111827'
  ctx.fillRect(0, 0, 1280, 720)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#75ebc3'
  ctx.font = '600 44px Segoe UI'
  ctx.fillText('Privacy shield on', 640, 364)
  ctx.textAlign = 'left'
}
export function paint(ctx, source, masks) {
  ctx.fillStyle = '#090c10'
  ctx.fillRect(0, 0, 1280, 720)
  ctx.drawImage(
    source,
    ...fit(
      source.videoWidth || source.width,
      source.videoHeight || source.height,
    ),
  )
  ctx.fillStyle = '#000'
  for (const m of masks)
    ctx.fillRect(
      Math.floor(m.x),
      Math.floor(m.y),
      Math.ceil(m.w) + 1,
      Math.ceil(m.h) + 1,
    )
}
export function practice() {
  const c = document.createElement('canvas')
  c.width = 1280
  c.height = 720
  const g = c.getContext('2d')
  g.fillStyle = '#e7eaff'
  g.fillRect(0, 0, 1280, 720)
  g.fillStyle = '#5545cc'
  g.fillRect(0, 0, 22, 720)
  g.font = 'bold 23px Segoe UI'
  g.fillText('PRACTICE     /     SAMPLE SLIDE', 90, 110)
  g.fillStyle = '#171d3a'
  g.font = 'bold 72px Segoe UI'
  g.fillText('Design workshop', 85, 250)
  g.font = '34px Segoe UI'
  g.fillText('Try hiding the access code below.', 90, 323)
  g.fillStyle = 'white'
  g.fillRect(90, 406, 730, 170)
  g.fillStyle = '#606778'
  g.font = '26px Segoe UI'
  g.fillText('DEMO ACCESS CODE', 125, 461)
  g.fillStyle = '#171d3a'
  g.font = 'bold 56px Consolas'
  g.fillText('714 602', 125, 535)
  for (let i = 0; i < 5; i++) {
    g.fillStyle = ['#6352eb', '#9f99ff', '#34389c', '#8390f7', '#6c60dd'][i]
    g.beginPath()
    g.arc(1270, 680, 410 - i * 78, 0, Math.PI * 2)
    g.fill()
  }
  return c
}
