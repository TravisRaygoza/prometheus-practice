import { bump, clamp, ease, frac, gauss, mix, tau } from './rig'

// Seconds, and a representative still for reduced motion and preview buttons.
export const breaks = {
  study: ['Study', 10, 3.29],
  stretch: ['Stretch', 4.6, 2.1],
  nap: ['Nap', 7, 4.1],
  portal: ['Vanish', 6, 3.65],
} as const
export type BreakName = keyof typeof breaks
export const isBreak = (state: string): state is BreakName => Object.hasOwn(breaks, state)

// Leave breathing room between bits. Only visible idle time advances the sequence.
const schedule: [number, BreakName][] = [
  [7, 'study'],
  [25, 'stretch'],
  [39, 'portal'],
  [56, 'nap'],
  [74, 'study'],
  [96, 'nap'],
  [115, 'stretch'],
  [131, 'portal'],
]
export function activity(seconds: number) {
  const t = seconds % 148
  const entry = schedule.find(([start, name]) => t >= start && t < start + breaks[name][1])
  return entry && { name: entry[1], time: t - entry[0] }
}

export function resting(clock: number, elapsed: number, name?: BreakName, time = 0) {
  const { sin, cos } = Math
  // Faster close than open. The brief second blink only happens on some glances.
  const blinkAt = (at: number) => {
    const v = (elapsed + 21.7 - at) % 21.7
    return ease(v / 0.075) * (1 - ease((v - 0.113) / 0.13))
  }
  const blink = Math.max(...[1.25, 4.64, 5.01, 8.7, 12.5, 15.1, 18.73, 19.1].map(blinkAt))
  const down = bump(elapsed % 18, 1.52, 3.4, 0.24)
  const glance = bump(elapsed % 16.5, 5.26, 6.8, 0.28)
  const up = bump(elapsed % 19, 11, 12.87, 0.3)
  const study = name === 'study' ? bump(time, 0, 10, 0.8) : 0
  const nap = name === 'nap' ? bump(time, 0, 6.45, 1.12) : 0
  const stretch = name === 'stretch' ? bump(time, 0, 4.6, 1.16) : 0
  const wake = name === 'nap' ? gauss(time - 6.32, 0.29) : 0
  const portal = name === 'portal' ? bump(time, 0, 6, 0.74) : 0
  const dip =
    name === 'portal'
      ? ease((time - 0.84) / 0.83) - 0.52 * ease((time - 2.58) / 0.72) - 0.48 * ease((time - 4) / 0.68)
      : 0
  const spring =
    name === 'portal'
      ? -gauss(time - 0.83, 0.23) - 1.4 * gauss(time - 4.65, 0.22) + 0.46 * gauss(time - 4.94, 0.2)
      : 0
  // Follow a line, flick back to the margin, then follow the free corner of a page.
  const page = time < 5 ? time - 2.8 : time - 6.5
  const scan = frac((time < 3.8 ? time - 0.64 : time - 3.8) / 1.14)
  const read = -0.8 + 1.6 * (ease(scan / 0.87) - ease((scan - 0.87) / 0.13))
  const turn = bump(page, -0.3, 1.28, 0.3)
  const follow = mix(read, cos(Math.PI * ease(page)), turn)
  const peek = bump(time, 3.1, 4.2, 0.18) * portal
  const tilt =
    0.04 * sin(clock * 1.18) +
    0.08 * (up - glance) +
    0.22 * nap -
    0.14 * stretch * sin(1.8 * time) +
    0.08 * study * follow -
    0.3 * peek
  return {
    idleTime: clock,
    lookX: mix(0.52 * down - 0.89 * glance + 0.75 * up + peek * sin(6 * time), follow, study),
    lookY: mix(0.8 * down - 0.68 * up - 0.88 * stretch + 0.75 * portal, 0.99 - 0.36 * turn, study),
    blink: Math.max(blink, nap, 0.99 * stretch, bump(time, 0.92, 1.71) * portal),
    talk: 0,
    tilt,
    nap,
    stretch,
    wake,
    study,
    bookTime: study ? time : 0,
    lift: -18 * stretch + 12 * nap - 17 * wake + 4 * study * sin(time * 5),
    portal,
    dip,
    spring,
    thought: 0,
    strength: 0,
  }
}
export type Rest = ReturnType<typeof resting>

export function interpolate(previous: Rest, next: Rest, weight: number) {
  const t = ease(clamp(weight))
  for (const key of Object.keys(next) as (keyof Rest)[]) {
    if (key === 'idleTime') continue
    if (key === 'bookTime') {
      if (!next.study) next.bookTime = previous.bookTime
    } else next[key] = mix(previous[key], next[key], t)
  }
  return next
}

// An elliptical portal has a back lip behind the character and a bright front
// lip on top. Clip the character at the rim so it actually passes through.
export function gateway(ctx: CanvasRenderingContext2D, pose: Rest, front: boolean) {
  const { portal, idleTime } = pose
  if (!portal) return
  ctx.save()
  ctx.translate(320, 567)
  ctx.scale(portal, portal)
  ctx.lineCap = 'round'
  const ring = (radius: number, width: number, color: string, start = 0, end = tau) => {
    ctx.beginPath()
    ctx.ellipse(0, 0, radius, 0.17 * radius, 0, start, end)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  if (!front) {
    ring(198, 25, '#9085f745')
    ctx.fillStyle = '#160f32'
    ctx.fill()
    ring(196, 12, '#7555df')
    ring(179, 5, '#8fdaff')
    for (let j = 0; j < 3; j++) ring(85 + 30 * j, 4, '#926def', idleTime * 5 + j, idleTime * 5 + j + 3.6)
  } else {
    ring(197, 15, '#604bc8', 0, Math.PI)
    ring(193, 7, '#80ffe6', 0, Math.PI)
    for (let i = 0; i < 11; i++) {
      const a = idleTime * 2.4 + i * 2.4
      const v = frac(i * 0.184 + idleTime * 0.64)
      ctx.save()
      ctx.translate((207 + 27 * v) * Math.cos(a), Math.sin(a) * 29 - 130 * v)
      ctx.scale(1 - v, 1 - v)
      ctx.fillStyle = i % 3 ? '#9dfff7' : '#ffdc78'
      ctx.fillRect(-2.5, -11, 5, 22)
      ctx.fillRect(-9, -2.5, 18, 5)
      ctx.restore()
    }
  }
  ctx.restore()
}
