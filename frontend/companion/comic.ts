// Three comic shorts share a global clock for the gags and a local clock for the idle cycles.
import { alien, bump, clamp, ease, frac, gauss, gold, ink, mint, mix, rng, sides, sq, tau } from './rig'
const { sin, cos, abs, pow, min, max, atan2, PI: pi } = Math
const white = 0xfffcfd
const popAt = (k: number) => (k < 0 ? 12.92 : 13.15)
const backAt = (k: number) => (k < 0 ? 17.8 : 18.01)

export function drawComic(ctx: CanvasRenderingContext2D, t: number, weight = 1, clock = 0) {
  const v = t < 5 ? t : t < 11 ? t - 5 : t - 11
  const period = t < 5 ? 5 : t < 11 ? 6 : 9

  const bob = mix(-sin(clock * 2.53), sin(((tau * v) / period) * 3), weight)
  const sick = weight * bump(t, 1.14, 3.59, 0.48)
  const pulseAt = (stamp: number, w: number) => {
    return gauss(t - stamp, w) * weight
  }
  const retch = pulseAt(2.06, 0.14) + pulseAt(2.64, 0.16)
  const hurl = pulseAt(1.9, 0.096) + pulseAt(2.48, 0.101)
  const mad = weight * bump(t, 5.2, 8.25, 0.15)
  const anger = ease((t - 5.29) / 2.2) * mad
  const soot = weight * bump(t, 8.17, 10.55, 0.43)
  const pulse = pulseAt(5.42, 0.14) + pulseAt(6.08, 0.14) + pulseAt(6.78, 0.17)
  const worry = weight * bump(t, 12.84, 18.4, 0.26)
  const scare = weight * bump(t, 15.32, 16.65, 0.24)
  const dead = scare
  const small = 0.55 * scare + 0.26 * sick
  const erupt = weight * bump(t, 7.02, 8.22, 0.18),
    balloon = weight * ease((t - 7) / 1.13) * (1 - ease((t - 8.15) / 0.15))
  const jolt = pulseAt(13.03, 0.11) + pulseAt(13.29, 0.095) + pulseAt(17.83, 0.1) + pulseAt(18.07, 0.095)
  const tiny = weight * bump(t, 8.16, 10.65, 0.38)
  const shock = 0.46 * retch + 0.65 * erupt + 0.65 * jolt
  const ta =
    0.2 * sick * sin(15 * v) + 0.37 * pulse + 0.37 * jolt + 0.23 * balloon * sin(31 * v) + 0.42 * retch
  const shake = mad * (2 + 5 * anger) * sin(v * 55)
  const lean =
    mix(-0.085 + 0.049 * sin(clock * 1.4), 0.048 * sin(((tau * v) / period) * 2) - 0.066, weight) -
    0.07 * sick -
    0.18 * retch +
    0.09 * hurl +
    0.12 * mad +
    0.13 * soot -
    0.1 * worry * cos(7 * v) +
    0.06 * scare
  const x = 320 + shake - 24 * retch + 14 * worry * sin(v * 5) + 5 * sick * cos(35 * v)
  const y =
    mix(291, 322, weight) +
    7 * bob +
    12 * retch -
    24 * hurl +
    15 * mad +
    23 * balloon +
    16 * pulse +
    12 * tiny -
    27 * worry +
    26 * scare
  const z =
    mix(0.91, 0.815, weight) -
    0.12 * hurl +
    0.044 * retch +
    0.04 * pulse +
    0.096 * anger +
    0.08 * balloon -
    0.245 * tiny -
    0.093 * worry +
    0.074 * jolt -
    0.21 * scare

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
  } = alien(ctx, {
    time: v,
    period,
    spring: ta,
    small,
    shock,
    dead,
    comic: true,
    sick,
    anger,
    soot,
  })
  const origin = { x, y }
  const wrist = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ]
  function dash(x: number, y: number, rotA: number, f: number, c: number) {
    if (f < 0.01) return
    save()
    at(x, y)
    rot(rotA)
    size(f)
    for (const i of [-1, 0, 1]) {
      save()
      rot(i * 0.51)
      M(6, 0)
      L(i ? 29 : 40, 0)
      rule(8, c)
      back()
    }
    back()
  }
  function particle(x: number, y: number, r: number, angle: number, c: number) {
    if (r <= 0.01) return
    save()
    at(x, y)
    rot(angle)
    size(r)
    M(0, -1)
    B(0.1, -0.28, 0.5, 0.43, 1, 0.1)
    B(0.39, 0.55, 0.1, 0.58, 0.07, 1)
    B(-0.25, 0.2, -0.43, 0.13, -1, 0)
    B(-0.27, -0.05, -0.03, -0.69, 0, -1)
    fill(c)
    back()
  }
  function puff(x: number, y: number, r: number, a: number, phase: number, c: number = white) {
    if (r <= 0.1 || a <= 0.01) return
    save()
    at(x, y)
    size(r)
    rot(phase)
    ctx.globalAlpha *= clamp(a)
    // Fill each silhouette as one path so translucent lobes fade together.
    for (const i of [0, 1]) {
      for (let j = 0; j < 7; j++) {
        const th = (j * tau) / 7,
          z = 0.53 + 0.08 * sin(j * 2 + phase)
        oval(0.62 * sin(th), 0.56 * cos(th), z + 0.04 * (1 - i), z + 0.04 * (1 - i))
      }
      oval(0, 0, 0.74, 0.72)
      fill(i ? c : 0xa08ae2)
    }
    M(0.14, -0.38)
    B(-0.3, -0.76, -0.91, 0.14, -0.14, 0.44)
    B(0.33, 0.63, 0.46, 0.02, 0.09, 0.0)
    rule(0.09, 0xb49ce6, 0.66)
    back()
  }
  function sparks(x: number, y: number, age: number, radius: number, count: number) {
    if (age <= 0 || age >= 1) return
    for (let i = 0; i < count; i++) {
      const a = (tau * i) / count
      const r = (1 - sq(1 - age)) * radius * (0.55 + 0.45 * rng(2 + i))
      star(
        x + sin(a) * r,
        y + cos(a) * r + 20 * sq(age),
        10 * sin(pi * age),
        a + age,
        false,
        i % 2 ? gold : white,
      )
    }
  }
  function drop(x: number, y: number, s: number, angle: number) {
    if (s < 0.01) return
    save()
    at(x, y)
    rot(angle)
    size(s)
    M(0, -23)
    B(-6, -11, -26, 13, -10, 20)
    B(8, 29, 27, 14, 0, -23)
    Z()
    grad(0xe1fcff, 0x34bffc, -20, 14)
    paint(3.5)
    dot(-5, 9, 3, 6, white)
    back()
  }
  function pupil(k: number, dx: number, dy: number, blink: number, radius: number = 1) {
    save()
    at(k * 72, 5)
    size(k * radius, max(0.057, 1 - 0.98 * blink) * radius)
    rot(-0.17)
    oval(0, 0, 39, 47)
    grad(0x0e0923, 0x382666, -31, 48)
    paint(5)
    dot(dx * k, dy, 24, 30, 0x130e2d)
    dot(dx * k - 10, dy - 17, 11, 10, white)
    dot(dx * k - 22, dy - 2, 4, 4, white)
    dot(10, 30, 9, 3, 0xab8df3, 0.76)
    back()
  }
  function mouth(y: number, r: number, a: number) {
    save()
    at(0, y)
    size(r, max(0.1, a))
    M(-1, -0.32)
    B(-0.7, 1.19, 0.74, 1.2, 1, -0.32)
    B(0.47, -0.2, -0.49, -0.2, -1, -0.32)
    fill(ink)
    M(-0.62, 0.4)
    B(-0.4, 0.11, 0.4, 0.11, 0.62, 0.4)
    B(0.41, 0.85, -0.32, 1, -0.62, 0.4)
    fill(0xff7895)
    back()
  }
  function friendly(dx: number, dy: number, talk: number, blink: number, eyebrow: number) {
    for (const k of sides) {
      pupil(k, dx, dy, blink)
      save()
      size(k, 1)
      at(69, -63 + 4 * bob + eyebrow * k * 8)
      M(-23, 0)
      B(-14, -16, 15, -23, 33, -6)
      rule(7)
      back()
    }
    mouth(46, 25, talk > 0 ? 12 + talk * (14 + 10 * sin(30 * t)) : 17)
  }
  function yuck() {
    // Two separate stomach heaves. The tongue lags the open jaw.
    if (t < 1.23 || t >= 3.44) {
      if (t > 3.44 && t < 4.7) {
        for (const k of sides) {
          save()
          at(k * 70, 4)
          M(-35, 8)
          B(-17, -34, 13, -34, 35, 8)
          rule(11)
          back()
        }
        mouth(42, 27, 27 + 11 * sin(24 * t))
        drop(141, -33, 1.04, -0.34)
        return
      }
      friendly(-5, 1, bump(t, 0.1, 1), gauss(t - 0.84, 0.055), bump(t, 0, 1.5) * sin(t * 5.1))
      return
    }
    const wide = bump(t, 1.77, 3.2, 0.16)
    for (let i = -5; i <= 5; i++) {
      const x = 10 * i
      M(x - 6, -93)
      L(x, -65 + 13 * cos(t * 9 + i))
      rule(4, 0x307843, 0.62 * sick)
    }
    for (const k of sides) {
      save()
      size(k, 1)
      at(76, 0)
      if (wide > 0.23) {
        M(31, -25 - 9 * retch)
        L(-24, 1)
        L(36, 27 + 7 * retch)
        rule(12)
      } else {
        oval(0, 1, 33, 27)
        fill(white, 6)
        dot(-3, -2, 5, 8, ink)
      }
      M(-34, -59)
      B(-22, -32, 5, -43, 34, -51)
      rule(8)
      const v = frac((t - 1.23) * 1.7 + k * 0.12)
      drop(65, -58 + 83 * v, 0.76 * sin(pi * v), -0.18)
      back()
    }
    if (wide > 0.16) {
      save()
      at(0, 48)
      size(1 + 0.38 * retch, 0.71 + 0.76 * retch)
      M(-43, -19)
      B(-14, -11, -13, -42, 8, -24)
      B(24, -11, 40, -35, 42, -9)
      B(48, 37, 21, 40, -6, 34)
      B(-28, 32, -45, 19, -43, -19)
      Z()
      fill(0x471538, 6)
      M(-26, -15)
      B(-15, -18, -12, -28, 2, -23)
      L(-3, -15)
      B(-12, -18, -11, -11, -26, -15)
      fill(white)
      const bend = 6 * sin(12 * t) + 7,
        tip = 39 + 14 * retch
      M(-25, 16)
      B(-35, tip + 3, bend + 14, tip + 26, 24 + bend, tip - 6)
      B(25 + bend, 11, 2, 0, -25, 16)
      Z()
      grad(0xee6486, 0xff9aa9, 7, 45)
      paint(4)
      M(0, 14)
      L(4, 29)
      rule(3, 0xbe3f66)
      back()
    } else {
      M(-32, 44)
      for (let i = 0; i < 5; i++) {
        L(-32 + 13 * (i + 1), 44 + 9 * (i % 2 ? 1 : -1))
      }
      rule(6)
    }
  }
  function bug(x: number, y: number, side: number, phase: number, s: number) {
    if (s < 0.01) return
    save()
    at(x, y)
    size(side * s, s)
    rot(0.17 * sin(t * 13 + phase))
    for (const j of sides) {
      save()
      at(-4, -9)
      rot(-0.54 + j * 0.67 * sin(46 * t + phase))
      oval(0, -16, 10, 22)
      fill(0xd0eaff, 3)
      back()
    }
    oval(0, 1, 24, 18)
    fill(0x4f327c, 4)
    M(-9, -14)
    B(-14, -3, -14, 5, -9, 17)
    rule(6, 0xffb047)
    for (const k of sides) {
      dot(11 + 7 * k, -2, 6, 9, white)
      dot(13 + 7 * k, -2, 2.6, 4.3, ink)
    }
    M(6, 9)
    B(10, 13, 13, 13, 17, 9)
    rule(2.7, white)
    back()
  }
  function fury() {
    if (t < 5.24 || t > 10.72) {
      friendly(-5, 1, 0, 0, 0)
      return
    }
    if (t > 8.095) {
      for (const k of sides) {
        save()
        size(k, 1)
        at(74, 0)
        oval(0, 0, 36, 41)
        fill(white, 6)
        dot(4, 8, 5, 8, ink)
        M(-21, -54)
        L(8, -56)
        rule(7)
        for (let j = 0; j < 3; j++) {
          M(16 + j * 11, 47)
          L(6 + j * 11, 63)
          rule(6, 0x422644, 0.7 * soot)
        }
        back()
      }
      oval(0, 43, 8, 10 + 6 * abs(sin(29 * t)))
      fill(ink)
      return
    }
    for (const k of sides) {
      save()
      size(k, 1)
      M(20, 3)
      B(49, 64, 124, 54, 130, -39)
      L(20, 3)
      Z()
      fill(0xfffadf, 6)
      save()
      M(20, 3)
      B(49, 64, 124, 54, 130, -39)
      Z()
      ctx.clip()
      ctx.beginPath()
      dot(61, 0, 25 - 14 * anger, 23 - 4 * anger, ink)
      dot(57, 3, 4, 5, 0xff433b)
      back()
      M(11, 3)
      B(32, -1, 114, -33, 139, -48)
      rule(14)
      M(14, -19)
      L(30, -14)
      rule(4)
      M(102, 48)
      L(128, 38)
      rule(4, ink, 0.6)
      back()
    }
    save()
    at(0, 67)
    size(0.87 + 0.25 * mad, 0.87 + 0.28 * pulse)
    M(-63, 11)
    B(-44, -34, 47, -29, 63, 13)
    B(43, 23, -35, 24, -63, 11)
    Z()
    fill(white, 7)
    if (pulse > 0.29) {
      M(-53, 10)
      B(-25, -12, 23, -10, 53, 12)
      L(31, 13)
      B(11, 9, -25, 11, -53, 10)
      fill(ink)
    } else {
      M(-54, 6)
      B(-34, -6, 16, -1, 51, 6)
      rule(3)
      for (let j = -2; j <= 2; j++) {
        M(j * 15, 1)
        L(j * 15, 13)
        rule(2, 0x6b3958)
      }
    }
    back()
    save()
    at(72, -73)
    rot(0.13)
    size(0.74 + 0.28 * mad + 0.18 * sin(17 * t))
    for (let n = 0; n < 4; n++) {
      M(7, -26)
      B(7, -10, 10, -7, 26, -7)
      rule(11, 0x9a082a)
      M(7, -26)
      B(7, -10, 10, -7, 26, -7)
      rule(6, white)
      rot(pi / 2)
    }
    back()
  }
  function explode() {
    const a = t - 8.07
    if (a < 0 || a > 1.55) return
    if (a < 0.7) {
      save()
      at(320, 348)
      rot(0.07 * t)
      size(min(1, a * 6.5) * (1 - ease((a - 0.23) / 0.44)) + 0.0001)
      for (let j = 0; j < 36; j++) {
        const th = (tau * j) / 36,
          r = j % 2 ? 155 + 34 * rng(j) : 269 + 51 * rng(j + 3)
        if (!j) M(0, -r)
        else L(r * sin(th), -r * cos(th))
      }
      Z()
      fill(0xffc641, 10, 0xff632e)
      back()
    }
    for (let j = 0; j < 15; j++) {
      const f = clamp((a - 0.09 * rng(j)) / (1.23 + 0.25 * rng(j + 50)), 0, 1)
      const angle = (j * tau) / 15,
        r = (1 - pow(1 - f, 3)) * (194 + 77 * rng(j + 56))
      const rad = (74 + 43 * rng(j + 15)) * min(1, f * 9) * (1 - ease((f - 0.31) / 0.7))
      puff(
        320 + cos(angle) * r,
        336 + sin(angle) * r - 82 * sq(f),
        rad,
        1 - ease((f - 0.28) / 0.7),
        j + f * 4,
        j % 3 ? white : 0xffefcf,
      )
    }
    if (a < 0.76) {
      puff(320, 336, 160 * ease(a / 0.14) * (1 - ease((a - 0.25) / 0.46)), 1, 2 * a)
    }
    sparks(320, 321, a / 1.12, 390, 24)
  }
  function handsFace() {
    if (t < 12.94 || t > 18.26) {
      const laugh = bump(t, 18.4, 19.84)
      friendly(
        -5,
        1,
        bump(t, 11.15, 12.89) + laugh,
        max(gauss(t - 11.6, 0.069), gauss(t - 18.45, 0.073)),
        0.81 * bump(t, 11, 20) * cos(6 * t),
      )
      if (laugh > 0.01) drop(142, -33 + 18 * abs(sin(3 * t)), laugh, -0.19)
      return
    }
    if (t >= 15.44 && t < 16.55) {
      for (const k of sides) {
        M(k * 71 - 32, -2)
        L(k * 71 + 32, -2)
        rule(15)
      }
      dot(0, 39, 9, 5, ink)
      return
    }
    const look = sin((t - 13.03) * 5.2)
    for (let i = -4; i <= 4; i++) {
      const x = i * 11
      M(x, -96)
      L(x + 6, -48 + 8 * abs(i) + 5 * sin(9 * t + i))
      rule(4, 0x3278b2, 0.65)
    }
    for (const k of sides) {
      const f = 1 + 0.03 * sin(t * 37 + k)
      oval(k * 72, -5, 45 * f, 47 * f)
      fill(white, 8)
      dot(k * 72 + look * 13, 12, 7, 10, ink)
    }
    oval(0, 59, 22, 24 + 5 * cos(19 * t))
    fill(0x481435, 6)
    dot(1, 69, 13, 7, 0xff8189)
    drop(-141, -48 + 41 * frac(t * 1.3), 0.98, 0.18)
  }
  // The magic cuffs, palms and boots are all articulated separately.
  function sleeve(k: number) {
    save()
    size(k, 1)
    let x = 98 + 7 * bob,
      y = 184 + 6 * sin(((tau * v) / period) * 4 + k),
      ex = 95,
      ey = 169,
      r = 0,
      spread = 0.2,
      palm = 0
    const pose = (ax: number, ay: number, bx: number, by: number, a: number, p: number, f: number) => {
      f *= weight
      x = mix(x, ax, f)
      y = mix(y, ay, f)
      ex = mix(ex, bx, f)
      ey = mix(ey, by, f)
      r = mix(r, a, f)
      palm = mix(palm, p, f)
    }
    if (t < 5) {
      pose(158, 122, 120, 185, 1, 1, bump(t, 0.13, 1.36, 0.29) * Number(k < 0))
      pose(k === 1 ? 51 : 29, k === 1 ? 103 : 178, 125, 203, 0.2, 0, bump(t, 1.11, 2.02, 0.18))
      pose(
        k === 1 ? 97 : 32,
        k === 1 ? 85 + 9 * retch : 164 + 10 * retch,
        117,
        201,
        -0.38,
        Number(k === 1),
        bump(t, 1.86, 3.53, 0.21),
      )
      pose(125, 69 + 6 * sin(t * 19), 146, 170, 0.33, 1, Number(k < 0) * bump(t, 3.41, 4.9, 0.24))
    } else if (t < 11) {
      pose(
        94 + 5 * sin(41 * t),
        131 - 28 * mad + 7 * cos(38 * t),
        143,
        210,
        -0.18,
        0,
        bump(t, 5.24, 8.2, 0.18),
      )
      pose(119, 133 + 13 * sin(t * 14 + k), 97, 179, 0.87, 1, bump(t, 8.15, 10.86, 0.24))
    } else {
      const q = t - popAt(k),
        h = t - backAt(k)
      pose(154, 126 + 13 * sin(8 * t), 145, 195, 0.34, 1, bump(t, 11.12, 12.85, 0.24))
      pose(
        156 - 47 * gauss(q - 0.09, 0.095) - 18 * gauss(h + 0.02, 0.065),
        112 + 31 * gauss(q - 0.12, 0.2) + 34 * gauss(t - 15.9, 0.48) + 11 * sin(11 * t),
        126,
        179,
        0.49,
        1,
        bump(t, 12.66, 18.55, 0.22),
      )
      pose(15, 153, 92, 194, -0.48, 0, bump(t, 18.48, 19.9, 0.26))
    }
    const a = atan2(y - ey, x - ex),
      freehand = weight > 0.45 && t >= popAt(k) && t < backAt(k)
    for (let i = 0; i < 3; i++) {
      M(61, 143)
      B(ex, ey, ex, ey, x, y)
      rule(i === 0 ? 55 : i === 1 ? 45 : 32, i === 0 ? ink : i === 1 ? 0x382168 : 0x50328c)
    }
    save()
    at(x, y)
    rot(a + pi / 2)
    M(-19, 12)
    L(19, 12)
    rule(11, 0x21103c)
    M(-19, 12)
    L(19, 12)
    rule(6, 0xb584ff)
    if (freehand) {
      oval(0, 0, 23, 15)
      fill(0x231440, 4, 0xa67afb)
      dot(0, 0, 12, 6, 0x120d2a)
      star(1, 0, 7, 4 * t, false, mint)
    }
    back()

    // Express the moving cuff in stage coordinates, independent of the caller's scale.
    wrist[(1 + k) / 2] = {
      x: origin.x + z * (k * x * cos(lean) - y * sin(lean)),
      y: origin.y + z * (k * x * sin(lean) + y * cos(lean)),
    }
    if (!freehand) {
      save()
      at(x, y)
      rot(r)
      size(1.07 + 0.11 * mad + 0.12 * bump(t, 11.2, 18.5))
      glove(palm > 0.57, spread + sin(t * 10) * 0.62)
      back()
    }
    back()
  }
  function runner(stride: number, active: number, grow: number, steps: number) {
    // Sneakers with alternating stance, little toes and an airborne arc.
    for (const k of sides) {
      const f = stride + (k === 1 ? 0 : pi),
        a = sin(f) * active,
        b = max(0, cos(f)) * active
      const x = k * 10 + a * 27,
        y = 45 - 22 * b
      save()
      at(0, 14)
      size(1, max(0.01, grow))
      at(0, -14)
      for (let j = 0; j < 2; j++) {
        M(k * 9, 12)
        L(k * 10 + 11 * a + 5, 30 - 9 * b)
        L(x, y)
        rule(j ? 7 : 13, j ? 0x9372e8 : ink)
      }
      save()
      at(x, y)
      rot(a * 0.48)
      M(-11, -2)
      B(-7, -10, -3, -12, 5, -8)
      B(8, -5, 24, -6, 21, 5)
      L(-11, 5)
      Z()
      fill(0xffb93e, 4)
      M(-10, 4)
      L(19, 4)
      rule(4, white)
      back()
      back()
    }
    // Palm
    save()
    rot(0.11 * abs(cos(stride)) * active + 0.1 * steps)
    for (let pass = 0; pass < 2; pass++) {
      const pad = pass ? 0 : 9
      const c = pass ? mint : ink
      dot(0, -4, 29 + pad / 2, 25 + pad / 2, c)
      for (let j = -1; j <= 2; j++) {
        const yaw = 0.42 * (j - 0.5) + 0.1 * steps
        const len = 44 - (j === 2 || j === -1 ? 7 : 0)
        M(j * 11 - 5, -12)
        L(8 * (j - 0.5) + len * sin(yaw), -len * cos(yaw) - 6 + 3 * sin(j + t * 18))
        rule(16 + pad, c)
      }
      M(-14, -1)
      L(-38, -15 + 4 * sin(t * 14))
      rule(17 + pad, c)
    }
    for (const s of sides) {
      dot(s * 11 + 3, -8, 3.3, 5, ink)
      dot(s * 18 + 3, 0, 4, 2.4, 0xff869a)
    }
    M(-4, 0)
    B(-1, 7, 6, 7, 9, -1)
    rule(3.5)
    back()
  }
  function runaway(k: number) {
    const start = popAt(k),
      end = backAt(k)
    const hold = wrist[(1 + k) / 2]
    sparks(hold.x, hold.y, (t - start) / 0.46, 72, 8)
    sparks(hold.x, hold.y, (t - end) / 0.45, 76, 9)
    if (t < start || t >= end) return
    const a = t - start,
      b = end - t,
      fly = ease(a / 0.72),
      join = ease(b / 0.44)
    const stance = min(fly, join),
      plant = clamp(min(a / 0.72, b / 0.44), 0, 1)
    const delay = k > 0 ? 0.065 : 0,
      out = ease((t - 14.1 - delay) / 1.16),
      returning = ease((t - 16.42 - delay) / 1.06)
    const stride = (t - start) * tau * 4.23,
      active = bump(t, 14.06 + delay, 15.35 + delay, 0.21) + bump(t, 16.42 + delay, 17.57 + delay, 0.17)
    const direction = t < 16 ? k : -k,
      move = out - returning
    const sizeOnGround = 1.16,
      scale = mix(0.65, sizeOnGround, stance)
    const stretch = gauss(a - 0.735, 0.07) + gauss(b - 0.46, 0.074)
    const x = mix(hold.x, 320 + k * (96 + 310 * move), stance) + k * 93 * sin(pi * plant)
    const y =
      mix(hold.y, 539 + 4 * k, stance) - 126 * sin(pi * plant) - 14 * abs(sin(stride)) * active + 9 * stretch
    dot(x, 600 + 4 * k, 38 * stance + 0.06, 6, 0x100826, 0.52 * stance)
    if (active > 0.04)
      for (let i = 0; i < 3; i++) {
        const v = frac(t * 5.3 + i * 0.31)
        puff(x - direction * (29 + 76 * v), 583 - 22 * v, active * (12 + 6 * i), sin(pi * v) * 0.64, v * 1.5)
        M(x - direction * (49 + 32 * v), 515 + i * 15)
        L(x - direction * (75 + 70 * v), 515 + i * 15)
        rule(4, 0xb0f7ef, sin(pi * v) * 0.84 * active)
      }
    if (stretch > 0.04) for (const i of sides) dash(x + 43 * i, 583, i > 0 ? -0.27 : pi + 0.27, stretch, gold)
    save()
    at(x, y)
    size(direction * scale * (1 + 0.18 * stretch), scale * (1 - 0.21 * stretch))
    rot(0.8 * sin(plant * tau) + 0.15 * (1 - stance))
    runner(stride, active, ease(plant * 1.9), sin(17 * t))
    back()
  }

  save()
  at(x, y)
  rot(lean)
  size(z)
  boots(-1)
  boots(1)
  hoodie()
  save()
  const hs = 1 + 0.06 * sick + 0.1 * mad + 0.15 * balloon + 0.066 * scare
  rot(lean * 0.22)
  size(hs + 0.08 * hurl - 0.055 * retch, hs - 0.108 * hurl + 0.041 * retch)
  skull()
  antenna(-1)
  antenna(1)
  if (weight < 0.5) friendly(-7, -3, 0, ease(weight * 2), 0)
  else if (t < 5) yuck()
  else if (t < 11) fury()
  else handsFace()
  back()
  sleeve(-1)
  sleeve(1)
  back()

  ctx.globalAlpha *= weight
  if (t < 5) {
    if (sick) {
      for (const k of sides) {
        const dt = frac(t * 1.87 + 0.25 * k)
        dash(x + k * 195, y - 25, k < 0 ? pi + 0.43 : -0.43, retch, 0xcefc7c)
        for (let j = 0; j < 3; j++) {
          const a = frac(dt + j * 0.29),
            xx = x + k * (174 + 82 * a),
            yy = y + 14 - 144 * a
          if (retch > 0.18) {
            drop(xx, yy, retch * 0.77 * sin(pi * a), k * 0.75)
          } else {
            M(xx, yy)
            B(xx + 20, yy - 11, xx - 22, yy - 19, xx, yy - 30)
            rule(4, 0xcdff8b, 0.77 * sick * sin(pi * a))
          }
        }
      }
    }
    sparks(477, 288, (t - 3.45) / 0.87, 98, 6)
  } else if (t < 11) {
    if (anger > 0.15) {
      for (const k of sides)
        for (let j = 0; j < 3; j++) {
          const a = frac(t * 1.88 + 0.25 * j + 0.23 * k),
            w = anger * sin(pi * a)
          puff(320 + k * (168 + 113 * a), y - 5 - 156 * a, 38 * w, 0.87 * w, j + 3 * a, 0xffefd5)
        }
      for (let j = 0; j < 13; j++) {
        const a = frac(t * 1.9 + rng(93 + j))
        particle(
          320 + (j % 2 ? 1 : -1) * (168 + 106 * rng(j)),
          510 - 300 * a,
          10 * anger * sin(pi * a),
          4 * a,
          gold,
        )
      }
    }
    const b = t - 5
    if (t < 8.12) {
      const bx = 103 + 412 * ease(b / 2.92) + 22 * cos(5 * b),
        by = 242 - 86 * sin((pi * b) / 3) + 10 * cos(9 * b)
      bug(bx, by, 1, 0, bump(t, 5.04, 8.12, 0.2) * 0.85)
    }

    explode()
    if (soot) {
      for (let i = 0; i < 3; i++) {
        const f = frac(1.28 * t + i * 0.333)
        puff(305 + 41 * sin(8 * f + i), 186 - 61 * f, 16 * soot * sin(pi * f), 0.76, 2 * f, 0xc4aecf)
      }
    }
    for (const k of sides) {
      const f = bump(t, 9.11 + (k === 1 ? 0.38 : 0), 10.92, 0.34)
      bug(320 + k * (147 + 132 * (1 - f)), 293 + 42 * sin(8 * t + 2 * k), -k, k, f)
    }
  } else {
    for (const k of sides) runaway(k)

    if (scare) dash(205, 227, pi + 0.47, scare, 0xffdd5d)
    if (jolt > 0.16)
      for (const k of sides) dash(320 + k * 194, 261, k === 1 ? -0.51 : pi + 0.51, jolt, 0xfbda68)
    sparks(310, 463, (t - 18.47) / 0.69, 106, 8)
  }
}
