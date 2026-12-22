import type { Expression } from './draw'
import { type alien, ease, frac, gauss, ink, sides } from './rig'

type Rig = ReturnType<typeof alien>
const { sin, cos, PI: pi } = Math

// Each gesture has its own rhythm. The same beat moves his face, sleeves and props.
export function gesture({ extra, extraTime: t = 0, strength = 1 }: Expression) {
  const idea = extra === 'idea' ? strength : 0
  const love = extra === 'love' ? strength : 0
  const laugh = extra === 'laugh' ? strength : 0
  const lit = idea * ease((t - 0.48) / 0.28)
  const flash = idea * gauss(t - 0.79, 0.17)
  const hug = love * ease((t - 0.28) / 0.55)
  const pulse = gauss(frac(t * 1.34) - 0.26, 0.09) + 0.55 * gauss(frac(t * 1.34) - 0.49, 0.09)
  const beat = (1 + cos((t - 0.31) * 16)) / 2
  return { t, idea, love, laugh, lit, flash, hug, pulse, beat }
}
type Gesture = ReturnType<typeof gesture>

// Shared candy heart for the pupils, the hug and the little floating bubbles.
export function heart(r: Rig, x: number, y: number, radius: number, angle = 0) {
  if (radius < 0.1) return
  r.save()
  r.at(x, y)
  r.rot(angle)
  r.size(radius / 50)
  r.M(0, -22)
  r.B(27, -64, 79, -20, 32, 22)
  r.B(23, 30, 7, 43, 0, 46)
  r.B(-7, 43, -23, 30, -32, 22)
  r.B(-79, -20, -27, -64, 0, -22)
  r.grad(0xff91bc, 0xe81962, -39, 36)
  r.paint(6)
  r.M(-36, -9)
  r.B(-36, -19, -30, -24, -23, -24)
  r.rule(7, 0xfff4fb)
  r.dot(-33, 2, 3, 3, 0xffd0ef)
  r.back()
}

function lightbulb(r: Rig, { t, lit, flash }: Gesture) {
  r.save()
  r.at(211, -101 - 8 * flash + 5 * sin(t * 6))
  r.rot(0.19 + 0.09 * sin(t * 5))
  r.size(lit + 0.15 * flash)
  for (let j = -2; j <= 2; j++) {
    r.save()
    r.rot(j * 0.83)
    const d = 57 + 5 * sin(10 * t + j)
    r.M(0, -d)
    r.L(0, -d - 16 - 4 * flash)
    r.rule(8, 0xffdc62)
    r.back()
  }
  r.oval(0, 40, 15, 16)
  r.fill(0x8990f6, 6)
  r.M(-18, 29)
  r.B(-18, 13, -40, 12, -40, -8)
  r.B(-40, -60, 40, -60, 40, -8)
  r.B(40, 12, 18, 13, 18, 29)
  r.Z()
  r.grad(0xfffbc2, 0xffb01d, -34, 24)
  r.paint(6)
  r.M(-23, 37)
  r.L(23, 37)
  r.rule(11, ink)
  r.M(-18, 37)
  r.L(18, 37)
  r.rule(5, 0xdfd7ff)
  r.M(0, 27)
  r.L(0, 6)
  r.L(-13, -5)
  r.M(0, 6)
  r.L(13, -5)
  r.rule(6, 0x9d4f2c)
  r.M(-26, -10)
  r.B(-25, -20, -18, -26, -9, -28)
  r.rule(7, 0xffffff)
  r.back()
}

export function drawGestureEffects(r: Rig, g: Gesture) {
  const { t, lit, love, laugh } = g
  if (lit) lightbulb(r, g)
  for (const k of sides) {
    if (love) {
      for (let j = 0; j < 2; j++) {
        const p = frac(t * 0.75 + j * 0.5 + k * 0.13)
        const x = k * (196 + 29 * sin(pi * p))
        heart(r, x, 64 - p * 236, (j ? 31 : 20) * love * sin(pi * p), 0.31 * k * sin(t * 6 + j))
      }
    }
    if (!laugh) continue
    // A spray of tears arcs out of the outer corner of each squint.
    r.save()
    r.size(k, 1)
    for (let j = 0; j < 3; j++) {
      const p = frac(t * 1.24 + j / 3 + 0.07 * k)
      r.save()
      r.at(104 + p * 157, 14 - 155 * p + 254 * p * p)
      r.rot(Math.atan2(508 * p - 155, 157))
      r.size(laugh * sin(pi * p))
      r.M(-29, 0)
      r.B(4, -15, 18, -19, 21, -3)
      r.B(23, 17, 3, 19, -29, 0)
      r.fill(0x42c6ff, 4, 0x13568c)
      r.dot(9, -5, 6, 3.6, 0xe3ffff)
      r.back()
    }
    r.back()
  }
}
