// Mix a reel's joint targets with the continuously moving resting pose.
import type { Expression } from './draw'
import { drawBook } from './book'
import { drawGestureEffects, gesture, heart } from './expressions'
import { alien, bump, clamp, ease, frac, gauss, ink, mix, rng, sides, tau } from './rig'
const { sin, cos, atan2, exp, max, PI: pi } = Math
const period = 14
const cuts = [0, 2.25, 3.75, 5.75, 7.55, 9, 11.1, 12.83, 14]

export function drawMotion(ctx: CanvasRenderingContext2D, t: number, expression: Expression) {
  // New gestures use the neutral keyframe underneath, independent of reel offsets.
  if (expression.extra) t = 13.45
  const g = gesture(expression)
  const { idea, love, laugh, lit, flash, hug, pulse, beat } = g
  let idx = 0
  while (t >= cuts[idx + 1]) idx++
  const { strength = 1, study = 0, bookTime = 0, nap = 0, stretch = 0, wake = 0, tilt = 0 } = expression
  const mode = idx === 7 || strength < 0.5 ? 0 : idx
  const u = idx === 0 ? t + period - cuts[7] : t - cuts[idx]
  const next = cuts[idx + 1] - t
  // Keep the neutral cut selected while the limbs and antennae drift at their
  // own pace. Float and breathing have different periods so they slip in and out of sync.
  const idle = expression.idleTime
  const clock = idle === undefined ? t : 13.45 + idle * 0.34
  const breath = idle === undefined ? 0 : (1 - strength) * (0.5 + 0.5 * sin(idle * 1.88)) * (1 + nap * 0.38)
  const bob = expression.extra
    ? -sin((idle ?? g.t) * 2.53)
    : mix(-sin((idle ?? 0) * 2.53), sin(((tau * t) / period) * 7), strength)
  const sway = mix(sin((idle ?? 0) * 1.4), bob, strength)
  const wave = strength * bump(t, 0.1, 2.15, 0.32)
  const small = strength * bump(t, 3.64, 12.98, 0.32)
  const shock = strength * bump(t, 2.21, 3.73, 0.16)
  const cry = strength * bump(t, 3.72, 5.75)
  const dead = strength * bump(t, 5.72, 7.56)
  const pout = strength * bump(t, 7.52, 9.02)
  const cheer = strength * bump(t, 8.96, 11.12)
  const dizzy = strength * bump(t, 11.07, 12.86)
  const anticip = strength * gauss(t - 8.92, 0.16)
  const landing = strength * gauss(t - 9.86, 0.12)
  const leap = clamp((t - 8.97) / 0.85, 0, 1)
  const air = strength * 4 * leap * (1 - leap)
  const h = idx !== 7 ? strength * gauss(next - 0.07, 0.086) : 0
  const pop = strength * sin(16 * u) * exp(-4 * u)
  const zoom =
    0.91 +
    0.205 * shock -
    0.3 * dead -
    0.15 * cry -
    0.17 * pout +
    0.13 * cheer -
    0.05 * dizzy -
    0.135 * h +
    0.079 * pop -
    0.078 * anticip -
    0.112 * landing +
    0.084 * flash +
    0.059 * hug * (1 + pulse) +
    0.061 * laugh * beat
  const lean =
    -0.085 +
    0.049 * sway +
    0.035 * wave -
    0.08 * air +
    0.23 * dizzy * sin(u * 6) +
    0.1 * dead +
    0.114 * shock +
    0.13 * love * sin(3.7 * g.t) +
    laugh * (0.09 + 0.15 * sin(7 * g.t)) +
    0.16 * (idea - lit)
  const shiver = pout * 4 * sin(49 * u) + shock * 5 * cos(55 * u) * exp(-u * 2)

  const rig = alien(ctx, {
    time: clock,
    period,
    spring:
      mix(0.1 * sin(2.53 * (idle ?? 0) - 0.5) + 0.26 * wake, sin(17 * u) * exp(-3 * u), strength) +
      0.33 * flash +
      0.21 * laugh * sin(16 * g.t),
    small,
    shock,
    dead,
    wave,
    cry,
    dizzy,
    anticip,
    air,
    cheer,
    elapsed: u,
  })
  const {
    save,
    back,
    at,
    rot,
    size,
    M,
    L,
    B,
    Z,
    color,
    rule,
    paint,
    fill,
    grad,
    oval,
    dot,
    star,
    boots,
    hoodie,
    glove,
    antenna,
    skull,
  } = rig
  const pageTurn = bookTime < 5 ? bookTime - 2.8 : bookTime - 6.5
  const turn = bump(pageTurn, -0.24, 1.3, 0.31)
  const pageAngle = pi * ease(pageTurn)
  const bookY = 164 + 46 * (1 - study) + 3 * sin(bookTime * 3)
  const bookScale = ease(study)
  function arm(k: number, handOnly: boolean) {
    save()
    size(k, 1)
    const a = k === 1 ? wave : 0,
      swing = sin(t * 13.5)
    let x = 99 + 6 * bob,
      y = 191 + 8 * sin(((4 * pi * clock) / period) * 4 + 0.42 * k),
      elx = 94,
      ely = 165
    const pose = (ax: number, ay: number, bx: number, by: number, w: number) => {
      x += (ax - x) * w
      y += (ay - y) * w
      elx += (bx - elx) * w
      ely += (by - ely) * w
    }
    pose(183 + 15 * swing, 57 + 9 * sin(t * 12), 156, 183, a)
    pose(122 + 4 * sin(29 * u), 92 + 6 * cos(18 * u), 123, 204, shock)
    pose(26 + 5 * sin(9 * u), 189 + 4 * cos(18 * u), 105, 198, cry)
    pose(-22, 145 + (k === -1 ? 10 : 0), 94, 198, dead)
    pose(94, 101 + 4 * sin(35 * u), 127, 201, pout)
    pose(111 + 45 * air, 76 - 31 * air + 18 * sin(15 * u), 116 + 20 * air, 173 - 65 * air, cheer)
    pose(139, 148 + sin(9 * u) * 40 * k, 105, 171 + 30 * k, dizzy)
    pose(188 + 9 * sin(clock * 5 + k), 16 + 15 * k * sin(clock * 4), 186, 124, stretch)
    pose(20, 168 + k * 9, 110, 185, nap)
    if (k === 1) {
      pose(25, 102, 117, 192, idea)
      pose(214, 51 - 15 * flash + 7 * sin(g.t * 6), 202, 179, lit)
      pose(39, 80 + 15 * beat, 108, 184, laugh)
    } else {
      pose(123, 157, 104, 215, idea)
      pose(7, 168 + 17 * beat, 112, 206, laugh)
    }
    pose(157, 122, 135, 184, love)
    pose(53 - 6 * pulse, 172 + 5 * k, 115, 203, hug)
    const turning = k === 1 ? turn : 0
    pose(
      mix(134, 119 * cos(pageAngle), turning),
      bookY + mix(13, -51 - 47 * sin(pageAngle), turning),
      153,
      182 - 42 * turning,
      study,
    )
    if (!handOnly) {
      for (let i = 0; i < 3; i++) {
        M(62, 144)
        B(elx, ely, elx, ely, x, y)
        rule(i === 0 ? 55 : i === 1 ? 45 : 31, i === 0 ? ink : i === 1 ? 0x382168 : 0x50328c)
      }
      save()
      at(x, y)
      rot(atan2(y - ely, x - elx) + pi / 2)
      M(-18, 18)
      L(18, 18)
      rule(9, ink)
      M(-18, 18)
      L(18, 18)
      rule(5, 0x9a6bf4)
      back()
    } else {
      save()
      at(x, y)
      rot(a * (0.3 + 0.5 * swing) + shock * 0.22 + air * 0.7 + dizzy * 0.92 - dead * 1.2)
      if (lit && k === 1) {
        rot(0.26 * lit)
        for (const outer of [true, false]) {
          M(0, -3)
          L(0, -44 * lit)
          rule(outer ? 25 : 15, outer ? ink : 0x94f1d4)
        }
      }
      glove(a > 0.6 || shock > 0.6 || cheer > 0.55 || dizzy > 0.65 || stretch > 0.65, swing)
      back()
    }
    back()
  }
  function falls(k: number) {
    save()
    size(k, 1)
    at(72, 32)
    const length = 140 * ease(u / 0.34) * (1 - ease((u - 1.74) / 0.23))
    if (length < 1) {
      back()
      return
    }
    const f = 25 * u + k
    const edge = (h: number, j: number) => {
      return (14 + h * 0.022 + 3 * cos(h * 0.15 - f)) * j + 4 * sin(h * 0.11 - f * 0.59)
    }
    for (let j = 0; j < 2; j++) {
      const q = j ? 0.4 : 1
      M(0, -2)
      for (let i = 0; i <= 42; i++) {
        const h = (length * i) / 42
        L(q * edge(h, 1) - j * 7, h)
      }
      for (let i = 42; i >= 0; i--) {
        const h = (length * i) / 42
        L(q * edge(h, -1) - j * 7, h)
      }
      Z()
      color(j ? 0x75edff : 0x28baff, 0.96)
      paint()
    }
    for (let j = 0; j < 4; j++) {
      const h = frac(u * 2.2 + j * 0.25) * length
      dot(edge(h, 1) - 7, h, 2.4, 6 * ease(h / 11), 0xddffff, 0.88)
    }
    oval(0, length, 24 + 3 * cos(f), 8)
    fill(0x4ad9ff)
    M(-22, length)
    B(-19, length + 10, 19, length + 10, 22, length)
    rule(3.5, 0xa4eeff)
    if (u > 0.26)
      for (let j = 0; j < 6; j++) {
        const v = frac(2.35 * u + j * 0.17),
          dx = (j % 3 ? 1 : -1) * v * (43 + j * 9)
        save()
        at(dx, length + v * (v * 136 - 117 + j * 4))
        rot((j % 3 ? -1 : 1) * (v * 3.5 - 1))
        const r = (j % 2 ? 6 : 5) * sin(v * pi) * cry
        dot(0, 0, r, 1.47 * r, 0x53daff)
        dot(-r * 0.36, -r * 0.27, 0.35 * r, 0.55 * r, 0xe0ffff)
        back()
      }
    back()
  }
  function eyes(k: number) {
    save()
    size(k, 1)
    at(72, 4)
    // Change expression at the closed part of a blink.
    if (((idx !== 0 && idx !== 7) || love || laugh) && strength < 1)
      size(1, 0.065 + 0.935 * ease(Math.abs(2 * strength - 1)))
    if (love >= 0.5 || laugh >= 0.5) {
      if (love) {
        heart(rig, 0, 0, 47 + 5 * pulse, 0.11 * sin(5 * g.t))
      } else {
        M(-32, 7)
        B(-16, -21 - 11 * beat, 7, -23, 34, 7)
        rule(14)
        dot(34, 11, 14, 8, 0x5cd4ff)
        dot(34, 9, 8, 3, 0xdfffff)
      }
      back()
      return
    }
    switch (mode) {
      case 0: {
        const dx = k * (11 + 4 * study) * clamp((expression.lookX ?? 0) + 0.95 * idea, -1, 1),
          dy = (11 + 5 * study) * clamp((expression.lookY ?? 0) - idea, -1, 1)
        const blink = clamp(expression.blink ?? max(gauss(t - 0.55, 0.06), gauss(t - 13.64, 0.06)))
        if (idle !== undefined && blink > 0.92) {
          M(-35, 0)
          B(-18, 8, 16, 8, 35, -2)
          rule(8)
          break
        }
        size(1 + wake * 0.13, (1 + wake * 0.15) * (1 - 0.95 * blink))
        rot(-0.19)
        oval(0, 0, 39, 47)
        grad(0x0e0923, 0x382666, -31, 48)
        paint(5)
        if (dx || dy) {
          // Keep a moving pupil and both highlights inside the eye when looking up.
          oval(0, 0, 39, 47)
          ctx.clip()
          ctx.beginPath()
        }
        dot(-7 + dx, -3 + dy, 25, 32, 0x140e31)
        dot(-12 + dx, -20 + dy, 11, 10, 0xffffff)
        dot(-25 + dx, -5 + dy, 4, 4, 0xf4e7ff)
        dot(13, 26, 9, 3, 0xab8df3, 0.78)
        if (lit) star(6 + dx, 5 + dy, (19 + 3 * cos(g.t * 9)) * lit, g.t * 1.4, true)
        break
      }
      case 1: {
        const s = 1 + 0.046 * cos(40 * u) * exp(-1.4 * u)
        oval(0, 0, 48 * s, 52 * s)
        fill(0xfffdfb, 9)
        break
      }
      case 2:
        M(-35, -20)
        L(35, -20)
        M(0, -18)
        L(0, 31)
        rule(17, 0x0f0b1e)
        break
      case 3:
        M(-34, 0)
        L(34, 0)
        rule(16, 0x0f0b1e)
        break
      case 4:
        M(29, -33)
        L(-28, 0)
        L(29, 33)
        rule(15, 0x100c22)
        break
      case 5:
        M(-32, 13)
        L(0, -25)
        L(32, 13)
        rule(14, 0x100c22)
        break
      case 6:
        rot(6 * u * k)
        M(0, 0)
        for (let j = 0; j <= 130; j++) {
          const a = j * 0.109,
            r = 3 + a * 2.96
          L(r * cos(a), r * sin(a))
        }
        rule(9)
        break
    }
    back()
  }
  function face() {
    if (mode === 1)
      for (let j = -4; j <= 4; j++) {
        const x = j * 10
        M(x - 9, -99)
        L(x, -46 + 7 * sin(u * 15 + j))
        rule(3, 0x6375b3, 0.7)
      }
    for (const k of sides) {
      if (!mode) {
        save()
        size(k, 1)
        at(69, -62 + 4 * bob)
        M(-26, -1)
        B(-14, -21, 15, -21, 31, -7)
        rule(7)
        back()
      }
      eyes(k)
    }
    switch (mode) {
      case 0:
        save()
        at(0, 32)
        size(
          1 - 0.69 * nap - 0.2 * stretch + 0.65 * laugh - 0.48 * (idea - lit),
          1 + 0.52 * clamp(expression.talk ?? 0) - 0.5 * nap + stretch + laugh * (0.28 + beat) + 0.52 * flash,
        )
        at(0, -32)
        M(-24, 33)
        B(-9, 39, 6, 39, 24, 30)
        B(20, 74, -16, 74, -24, 33)
        Z()
        fill(ink, 4)
        M(-15, 49)
        B(-7, 44, 8, 44, 15, 49)
        B(8, 66, -10, 63, -15, 49)
        fill(0xff6a91)
        back()
        break
      case 1:
        M(-23, 91)
        B(-24, 14, 25, 14, 24, 91)
        Z()
        fill(0x46183a, 7)
        M(-18, 87)
        B(-18, 65, 16, 65, 19, 87)
        Z()
        fill(0xff789c)
        break
      case 2:
        for (const k of sides) falls(k)
        dot(0, 36, 8, 8, ink)
        break
      case 3:
        dot(0, 38, 9, 6, ink)
        break
      case 4:
        M(-17, 31)
        B(-9, 41, 7, 41, 17, 31)
        M(-19, 26)
        L(-16, 43)
        M(19, 26)
        L(16, 43)
        rule(6)
        break
      case 5:
        M(-26, 31)
        B(-24, 53, -3, 53, 0, 31)
        B(1, 53, 25, 53, 26, 31)
        rule(8)
        break
      case 6:
        oval(0, 52, 13, 18)
        fill(0x471536, 6)
        dot(0, 60, 8.8, 6, 0xff7396)
    }
  }
  function fx() {
    if (expression.extra) drawGestureEffects(rig, g)
    if (shock) {
      for (const k of sides) {
        save()
        size(k, 1)
        at(166, -66)
        const s = shock * (0.88 + 0.14 * cos(23 * u))
        size(s)
        M(0, -4)
        L(-13, -65)
        L(12, -43)
        L(31, -89)
        L(48, -19)
        L(22, -36)
        L(15, -2)
        Z()
        fill(0xffdf46, 3)
        back()
      }
    }
    if (dead || wave)
      for (let j = -1; j <= 1; j++) {
        save()
        if (dead) {
          at(-201, -86)
          rot(pi + 0.47 + 0.41 * j)
        } else {
          at(185, 65)
          rot(-0.79 + j * 0.32)
        }
        const ff = frac(2.6 * u - j * 0.09),
          l = dead ? 6 + 19 * ff : 65 + 15 * ff
        M(l, 0)
        L(l + (dead ? 36 : 24), 0)
        rule(8, dead ? 0xfaeaff : 0x91ffef, sin(pi * ff) * (dead + wave) * 0.9)
        back()
      }
    if (pout)
      for (const k of sides) {
        const h = frac(1.7 * u)
        save()
        size(k, 1)
        at(153 + 56 * h, 84 + 12 * cos(5 * h))
        size((0.4 + 0.6 * h) * pout)
        M(-10, 0)
        L(-28, 8)
        B(-8, 7, -17, 29, 5, 20)
        B(21, 45, 42, 17, 30, 7)
        B(53, -16, 22, -37, 7, -23)
        B(-8, -35, -26, -15, -10, 0)
        Z()
        color(0xffedfc, 1 - h * h)
        paint()
        back()
      }
    if (dizzy) {
      save()
      at(0, -139)
      rot(-0.11)
      for (let j = 0; j < 3; j++) {
        const a = 5.8 * u + (j * tau) / 3
        for (let m = 0; m <= 15; m++) {
          const x = a - 0.065 * m
          if (!m) M(cos(x) * 180, sin(x) * 34)
          else L(cos(x) * 180, sin(x) * 34)
        }
        rule(4, 0xfff2fe, 0.78 * dizzy)
        star(180 * cos(a), 34 * sin(a), dizzy * (19 + 6 * sin(a)), 2 * u + j, true)
      }
      back()
    }
    if (cheer)
      for (const k of sides)
        for (let j = 0; j < 3; j++) {
          const f = frac(u * 1.29 + 0.32 * j)
          star(k * (179 + f * 86), -20 + j * 54 - 55 * f, cheer * sin(pi * f) * 15, f * tau * 0.22, true)
        }
  }

  // Motion streaks and confetti travel behind the figure on the transparent stage.
  if (air > 0) {
    for (const k of sides)
      for (let j = 0; j < 4; j++) {
        const a = frac(t * 3.3 + 0.23 * j)
        save()
        at(320 + k * (135 + j * 21), 300 + 212 * a)
        rot(-0.18 * k)
        M(0, 0)
        L(0, 18 + 34 * a)
        rule(5, 0x70ffe6, air * sin(pi * a))
        back()
      }
  }
  if (cheer) {
    for (let i = 1; i <= 46; i++) {
      const v = u - 0.08 - 0.55 * rng(81 + i),
        x = (i % 2 ? 1 : -1) * (90 + v * (100 + rng(42 + i) * 245)),
        y = 395 - v * (560 + 450 * rng(i)) + v * v * 601
      if (v < 0) continue
      save()
      at(320 + x, y)
      rot(9 * v + rng(i))
      size(cheer)
      if (i % 4 === 0) star(0, 0, 11, 0)
      else {
        M(-6, -3)
        L(7, -3)
        L(6, 5)
        L(-8, 5)
        Z()
        fill(i % 3 === 0 ? 0x6dfff1 : i % 3 === 1 ? 0xffce47 : 0xff72ae)
      }
      back()
    }
  }
  save()
  at(
    320 + shiver + 14 * dizzy * sin(u * 9),
    291 +
      (expression.lift ?? 0) +
      7 * bob +
      47 * anticip -
      35 * air +
      21 * landing +
      23 * h +
      18 * dead -
      13 * shock -
      17 * flash +
      laugh * (11 - 25 * beat),
  )
  rot(lean)
  const squash = 0.098 * h + 0.105 * anticip + 0.08 * landing - 0.041 * pop
  size(zoom * (1 + squash), zoom * (1 - squash))
  save()
  at(0, 55 * small)
  size(1 - 0.22 * small)
  boots(-1)
  boots(1)
  // Expand the hoodie from its hem and lift the shoulders and head with it.
  if (breath) {
    at(0, 206)
    size(1 + 0.045 * breath, 1 + 0.11 * breath)
    at(0, -206)
  }
  hoodie()
  back()
  save()
  at(0, -10 * breath + 6 * study + 11 * nap)
  rot(lean * 0.5 - 0.1 * wave + 0.042 * pop + tilt)
  size(1 + 0.095 * small, 1 - 0.045 * small)
  skull()
  antenna(-1)
  antenna(1)
  face()
  // Little brass spectacles settle onto the bridge of his nose when he reads.
  if (study) {
    save()
    ctx.globalAlpha *= ease(study)
    at(0, 51 * (1 - study))
    for (const edge of [true, false]) {
      M(-19, 7)
      B(-12, -3, 12, -3, 19, 7)
      for (const s of sides) {
        M(127 * s, -1)
        L(172 * s, -12)
        oval(73 * s, 11, 54, 52)
      }
      rule(edge ? 12 : 6, edge ? ink : 0xffdb69)
    }
    for (const s of sides) {
      M(73 * s - 36, -8)
      L(73 * s - 19, -24)
      rule(5, 0xf6fffe, 0.8)
    }
    back()
  }
  if (nap) {
    for (let j = 0; j < 3; j++) {
      const p = frac((idle ?? 0) * 0.43 + j / 3)
      save()
      at(159 + p * 53 + 10 * sin(p * tau), -39 - p * 134)
      rot(0.09 - p * 0.3)
      size((0.55 + p) * nap * sin(pi * p))
      M(-16, -17)
      L(15, -17)
      L(-14, 17)
      L(17, 17)
      rule(9, 0xffe695)
      back()
    }
  }
  fx()
  back()
  save()
  at(0, 55 * small - 7 * breath)
  size(1 - 0.22 * small)
  arm(1, false)
  arm(-1, false)
  if (hug) heart(rig, 0, 163, hug * (69 + 6 * pulse))
  if (bookScale > 0.001) {
    save()
    at(0, bookY)
    size(bookScale)
    drawBook(ctx, bookTime)
    back()
  }
  arm(-1, true)
  arm(1, true)
  back()
  back()
}
