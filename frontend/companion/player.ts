import { drawAlien } from './draw'
import { ease, mix } from './rig'
import {
  activity,
  breaks,
  gateway,
  interpolate,
  isBreak,
  resting,
  type BreakName,
  type Rest,
} from './downtime'

export const reels = {
  wave: ['Wave', 0, 2.2, 0.96],
  surprise: ['Surprise', 2.25, 1.48, 2.9],
  cry: ['T.T', 3.75, 2, 4.96],
  deadpan: ['-.-', 5.75, 1.8, 6.7],
  pout: ['>.<', 7.55, 1.45, 8.45],
  cheer: ['Celebrate', 9, 2.1, 9.54],
  dizzy: ['Dizzy', 11.1, 1.72, 12.3],
  idea: ['Aha!', 0, 2.8, 1.26],
  love: ['Heart eyes', 0, 3, 1.38],
  laugh: ['Laugh', 0, 2.6, 1.1],
  gag: ['¡Guácala!', 0, 5, 2.15],
  furious: ['One more bug', 5, 6, 7.83],
  hands: ['Out of hand', 11, 9, 14.7],
} as const
export type Scene = keyof typeof reels
type State = Scene | BreakName | 'idle' | 'thinking' | 'reply'
const lines: Partial<Record<Scene, [number, string][]>> = {
  gag: [
    [0, 'My old code?'],
    [1.63, '¡Guácala!'],
    [2.64, '[gags in Spanish]'],
    [3.48, 'I’m refactoring that.'],
  ],
  furious: [
    [0, 'One.'],
    [1, 'One. More.'],
    [1.62, 'One. More. Bug.'],
    [3.15, '💥'],
    [4.32, 'It brought a friend.'],
  ],
  hands: [
    [0, 'This is getting out of hand.'],
    [4.35, 'BOTH?!'],
    [5.49, '¡Vuelvan!'],
    [7.29, 'Never saying that again.'],
  ],
}

export function canvas(pixels: number) {
  const c = document.createElement('canvas')
  c.width = c.height = pixels
  c.setAttribute('aria-hidden', 'true')
  return c
}

type Frame = { expression: Rest; scene?: Scene; reelTime: number; activity?: BreakName }
function sample(state: State, t: number, clock: number, still: boolean, automatic: boolean): Frame {
  const bit = isBreak(state)
    ? { name: state, time: still ? breaks[state][2] : t }
    : state === 'idle' && automatic && !still
      ? activity(t)
      : undefined
  const p = resting(clock, t, bit?.name, bit?.time)
  const frame: Frame = { expression: p, reelTime: 13.45, activity: bit?.name }
  if (state === 'thinking') {
    p.thought = 1
    p.lookX = Math.cos(2.3 * t)
    p.lookY = -0.92
    p.tilt += 0.13 + Math.sin(3 * t) * 0.08
  } else if (state === 'reply') {
    p.talk = 0.5 - 0.42 * Math.cos(22 * t)
    p.lift -= 5 * Math.sin(12 * t)
  } else if (state !== 'idle' && !isBreak(state)) {
    const [, start, seconds, pose] = reels[state]
    frame.scene = state
    frame.reelTime = still ? pose : start + t
    p.strength = still ? 1 : ease(t / 0.26) * ease((seconds - t) / 0.34)
    p.tilt *= 1 - p.strength
    p.lookX *= 1 - p.strength
    p.lookY *= 1 - p.strength
  }
  return frame
}

function paint(c: HTMLCanvasElement, state: State, frame: Frame) {
  const ctx = c.getContext('2d')
  if (!ctx) return
  const px = c.width / 640
  ctx.setTransform(px, 0, 0, px, 0, 0)
  ctx.clearRect(0, 0, 640, 640)
  const { expression: p, scene, reelTime } = frame
  const comic = scene && lines[scene]
  gateway(ctx, p, false)
  ctx.save()
  if (p.portal) {
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(640, 0)
    ctx.lineTo(640, 567)
    ctx.ellipse(320, 567, 193, 33, 0, 0, Math.PI)
    ctx.lineTo(0, 567)
    ctx.closePath()
    ctx.clip()
  }
  // The three longer shorts use a slightly different camera and anchor.
  // Ease their framing back into the same resting silhouette at both ends.
  const lift = -18 * p.portal + 495 * p.dip + 14 * p.spring
  ctx.translate(320, 320 + lift)
  const scale = mix(1.15, 1, p.strength) * (1 - 0.09 * p.portal - 0.2 * p.dip)
  ctx.scale(scale * (1 + 0.07 * p.spring), scale * (1 - 0.045 * p.spring))
  ctx.translate(-320, -320)
  if (scene === 'idea' || scene === 'love' || scene === 'laugh')
    drawAlien(ctx, 'motion', reelTime, { ...p, extra: scene, extraTime: reelTime })
  else drawAlien(ctx, comic ? 'comic' : 'motion', reelTime, p)
  ctx.restore()
  gateway(ctx, p, true)
  if (p.thought > 0) {
    for (let j = 0; j < 3; j++) {
      ctx.beginPath()
      ctx.fillStyle = '#e5defe'
      ctx.arc(479 + 40 * j, 102 - 10 * Math.sin(p.idleTime * 6 - j), 11 * p.thought, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  if (c.dataset.pose !== state) c.dataset.pose = state
  if (c.dataset.activity !== frame.activity) {
    if (frame.activity) c.dataset.activity = frame.activity
    else delete c.dataset.activity
  }
}

export function draw(c: HTMLCanvasElement, state: State, time = 0, still = false) {
  paint(c, state, sample(state, time, time, still, true))
}

// One animation owner per canvas. The body has a continuous clock and each
// performance has a local playhead. Interruptions ease from the last drawn joints.
export function player(c: HTMLCanvasElement, canIdle: () => boolean, caption?: HTMLElement) {
  let raf = 0,
    timer = 0,
    visible = false,
    clock = 0,
    previousTime = 0
  let current: Frame | undefined
  function stop() {
    cancelAnimationFrame(raf)
    clearTimeout(timer)
    raf = timer = 0
  }
  function settle() {
    const still = !visible || !canIdle()
    if (!still && raf && c.dataset.pose === 'idle') return
    play('idle', still)
  }
  function play(state: State, still: boolean, manual = false, speechMs = 0) {
    stop()
    const scene: Scene | null =
      state !== 'idle' && state !== 'reply' && state !== 'thinking' && !isBreak(state) ? state : null
    const seconds = scene
      ? reels[scene][2]
      : isBreak(state)
        ? breaks[state][1]
        : state === 'reply'
          ? Math.max(1, speechMs / 1000)
          : Infinity
    const subs = scene ? lines[scene] : null
    if (caption && scene) caption.textContent = reels[scene][0]
    if (caption && isBreak(state)) caption.textContent = breaks[state][0]
    if (still || document.hidden) {
      current = sample(state, 0, clock, true, false)
      paint(c, state, current)
      previousTime = 0
      if (!manual && state !== 'idle' && state !== 'thinking') timer = window.setTimeout(settle, 1500)
      return
    }
    const start = performance.now()
    const prior = current
    const release = prior && (prior.expression.strength > 0.01 || subs) ? 0.17 : 0
    let last = -1
    function tick(now: number) {
      raf = 0
      if (document.hidden || (!visible && state === 'idle')) return
      const t = Math.max(0, (now - start) / 1000)
      if (t >= seconds) {
        settle()
        return
      }
      // Follow display refresh up to 60 fps. The tiny navigation icon needs
      // less repainting, but still samples the same real-time choreography.
      const frameNumber = Math.floor(t * (c.width < 150 ? 30 : 60) + 0.01)
      if (last !== frameNumber) {
        if (previousTime) clock += Math.max(0, Math.min(0.08, (now - previousTime) / 1000))
        previousTime = now
        const outgoing = prior && t < release
        const frame = sample(outgoing ? 'idle' : state, t, clock, false, !caption)
        if (outgoing) {
          frame.scene = prior.scene
          frame.reelTime = prior.reelTime
          interpolate(prior.expression, frame.expression, t / release)
        } else if (release) {
          frame.expression.strength *= ease((t - release) / 0.15)
        } else if (prior && t < 0.33) {
          const weight = frame.expression.strength
          interpolate(prior.expression, frame.expression, t / 0.33)
          frame.expression.strength = weight
        }
        current = frame
        paint(c, state, frame)
        if (caption && subs) {
          let phrase = subs[0][1]
          for (const [at, line] of subs) if (t >= at) phrase = line
          if (caption.textContent !== phrase) caption.textContent = phrase
        }
        last = frameNumber
      }
      raf = requestAnimationFrame(tick)
    }
    tick(start)
  }
  const observer = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting
    if (c.dataset.pose === 'idle') settle()
  })
  observer.observe(c)
  settle()
  return {
    play,
    settle,
    dispose() {
      observer.disconnect()
      stop()
    },
  }
}
