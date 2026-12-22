import { drawMotion } from './motion'
import { drawComic } from './comic'
import type { Rest } from './downtime'

/** Optional controls for the open-eyed pose. Positive gaze offsets look right and down. */
export type Expression = Partial<Rest> & {
  extra?: 'idea' | 'love' | 'laugh'
  extraTime?: number
}

/** Draw one frame in the original 640 by 640 coordinates. The caller sizes and clears the canvas. */
export function drawAlien(
  ctx: CanvasRenderingContext2D,
  reel: 'motion' | 'comic',
  seconds: number,
  expression: Expression = {},
) {
  const period = reel === 'motion' ? 14 : 20
  let time = Number.isFinite(seconds) ? seconds % period : 0
  if (time < 0) time = (time + period) % period
  ctx.save()
  ctx.beginPath()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  try {
    if (reel === 'motion') drawMotion(ctx, time, expression)
    else drawComic(ctx, time, expression.strength, expression.idleTime)
  } finally {
    ctx.beginPath()
    ctx.restore()
  }
}
