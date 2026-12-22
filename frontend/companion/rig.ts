// Vector artwork shared by both Prometheus reels. All lengths are in original stage units.
const { sin, cos, round, exp, floor, min, max, PI: pi } = Math
export const tau = pi * 2
export const ink = 0x160f32,
  mint = 0x9af7db,
  gold = 0xffde58
export const sides = [-1, 1] as const
export const clamp = (n: number, low = 0, high = 1) => min(high, max(low, n))
export const sq = (n: number) => n * n
export const gauss = (n: number, width: number) => exp(-sq(n / width))
export function ease(n: number) {
  const x = clamp(n)
  return x * x * (3 - 2 * x)
}
export const bump = (t: number, start: number, end: number, fade = 0.17) =>
  ease((t - start) / fade) * ease((end - t) / fade)
export const frac = (n: number) => n - floor(n)
// Seed particles by index so seeking to the same time always produces the same frame.
export const rng = (index: number) => frac(sin(index * 32.657 + 546.2) * 8239.921)
export const mix = (a: number, b: number, f: number) => a + (b - a) * f

function tint(a: number, b: number, amount: number) {
  if (amount <= 0) return a
  if (amount >= 1) return b
  let result = 0
  for (let shift = 0; shift <= 16; shift += 8) {
    result |= round(mix((a >> shift) & 255, (b >> shift) & 255, amount)) << shift
  }
  return result
}

function css(rgb: number, alpha = 1) {
  if (alpha >= 1) return '#' + (0x1000000 + rgb).toString(16).slice(1)
  return 'rgba(' + (rgb >> 16) + ',' + ((rgb >> 8) & 255) + ',' + (rgb & 255) + ',' + max(0, alpha) + ')'
}

interface Pose {
  time: number
  period: number
  spring: number
  small: number
  shock: number
  dead: number
  wave?: number
  cry?: number
  dizzy?: number
  anticip?: number
  air?: number
  cheer?: number
  elapsed?: number
  comic?: boolean
  sick?: number
  anger?: number
  soot?: number
}

export function alien(ctx: CanvasRenderingContext2D, pose: Pose) {
  const {
    time: t,
    period,
    spring,
    small,
    shock,
    dead,
    wave = 0,
    cry = 0,
    dizzy = 0,
    anticip = 0,
    air = 0,
    cheer = 0,
    elapsed: u = 0,
    comic = false,
    sick = 0,
    anger = 0,
    soot = 0,
  } = pose

  // M, L, B and Z follow the path commands of the original drawings.
  const save = () => ctx.save()
  const back = () => ctx.restore()
  const at = (x: number, y: number) => ctx.translate(x, y)
  const rot = (a: number) => ctx.rotate(a)
  const size = (x: number, y = x) => ctx.scale(x, y)
  const M = (x: number, y: number) => ctx.moveTo(x, y)
  const L = (x: number, y: number) => ctx.lineTo(x, y)
  const B = (a: number, b: number, c: number, d: number, e: number, f: number) =>
    ctx.bezierCurveTo(a, b, c, d, e, f)
  const Z = () => ctx.closePath()
  function color(c: number, alpha = 1) {
    ctx.fillStyle = css(c, alpha)
  }
  function stop(p: CanvasGradient, offset: number, c: number, alpha = 1) {
    p.addColorStop(offset, css(c, alpha))
  }
  function grad(a: number, b: number, top: number, bot: number) {
    const p = ctx.createLinearGradient(0, top, 0, bot)
    stop(p, 0, a)
    stop(p, 1, b)
    ctx.fillStyle = p
  }
  // Unlike Cairo, Canvas keeps the path after a fill, stroke, or clip.
  function rule(width: number, c = ink, alpha = 1) {
    ctx.lineWidth = width
    ctx.strokeStyle = css(c, alpha)
    ctx.stroke()
    ctx.beginPath()
  }
  function paint(width = 0, stroke = ink) {
    ctx.fill()
    if (width) rule(width, stroke)
    else ctx.beginPath()
  }
  function fill(c: number, width = 0, stroke = ink) {
    color(c)
    paint(width, stroke)
  }
  function oval(x: number, y: number, rx: number, ry: number) {
    M(x + rx, y)
    ctx.ellipse(x, y, rx, ry, 0, 0, tau)
    Z()
  }
  function dot(x: number, y: number, rx: number, ry: number, c: number, alpha = 1) {
    oval(x, y, rx, ry)
    color(c, alpha)
    paint()
  }
  function light(x: number, y: number, r: number, c: number, alpha: number) {
    const p = ctx.createRadialGradient(x, y, 0, x, y, r)
    stop(p, 0, c, alpha)
    stop(p, 0.38, c, alpha * 0.42)
    stop(p, 1, c, 0)
    ctx.fillStyle = p
    oval(x, y, r, r)
    paint()
  }
  function skin(plain: number, green: number, red: number) {
    return tint(tint(tint(plain, green, sick), red, anger), 0x4b4367, 0.32 * soot)
  }
  function star(x: number, y: number, r: number, angle: number, big: boolean = false, c: number = gold) {
    if (r < 0.1) return
    save()
    at(x, y)
    rot(angle)
    size(r)
    if (big) light(0, 0, 2.15, 0xffbe49, 0.49)
    M(0, -1)
    for (let j = 0; j < 4; j++) {
      B(0.17, -1, 0.22, -0.48, 0.37, -0.36)
      B(0.54, -0.21, 1, -0.16, 1, 0)
      rot(pi / 2)
    }
    Z()
    if (big) {
      grad(0xfffba0, 0xff9e30, -0.55, 1)
      paint(0.075, 0xfff5bd)
      star(0, -0.07, 0.53, 0, false, 0xfff8ab)
    } else fill(c)
    back()
  }
  function boots(k: number) {
    save()
    size(k, 1)
    at(28, 206)
    const kick = sin(((tau * t) / period) * 13 + 0.35) * k
    const stretch = sin(16 * u + 1.4) * cheer
    rot(
      -0.32 +
        (0.3 + 0.11 * wave + 0.2 * dizzy) * kick -
        0.1 * cry +
        0.11 * dead -
        0.14 * shock +
        0.51 * anticip +
        (k === 1 ? -0.62 : 0.15) * air +
        0.33 * dizzy * k,
    )
    const len = 46 + 8 * kick - 11 * anticip + 17 * air + 6 * stretch + 6 * dizzy - 6 * shock
    const toe = 5 + 6 * kick + 12 * air + 2 * stretch
    M(-20, -9)
    B(-19, 6, -23, len - 8, -17, len + 2)
    B(-9, len + 21, 28 + toe, len + 17, 20 + toe, len - 4)
    B(18 + toe, len - 12, 16, len - 10, 17, len - 23)
    L(21, -9)
    Z()
    grad(0x329799, 0xb9ffde, 10, len + 11)
    paint(5)
    M(-17, 21)
    L(17, 21)
    rule(5, 0x409ea3, 0.8)
    dot(9 + toe, len + 1, 5, 2.6, 0xe1fff6, 0.95)
    back()
  }
  function hoodie() {
    oval(0, 206, 73, 25)
    fill(0x231b51, 6)
    M(-52, 110)
    B(-61, 153, -90, 190, -76, 208)
    B(-57, 224, 55, 224, 76, 208)
    B(87, 196, 62, 142, 52, 110)
    Z()
    grad(0x1c1643, 0x513190, 110, 210)
    paint(6)
    M(-71, 203)
    B(-46, 213, 45, 214, 72, 203)
    rule(4, 0x8d5ece)
    M(-69, 154)
    B(-136, 121, -94, 66, -5, 74)
    B(80, 59, 132, 117, 70, 153)
    L(44, 134)
    L(-41, 142)
    Z()
    grad(0xb368fa, 0x532899, 96, 150)
    paint(6)
    M(-65, 128)
    B(-38, 112, -8, 133, 0, 145)
    B(12, 126, 43, 116, 67, 128)
    rule(9, 0x251545)
    for (const s of sides) {
      save()
      size(s, 1)
      M(33, 131)
      L(36, 162)
      rule(7)
      M(33, 131)
      L(36, 162)
      rule(4, 0xf1d3ff)
      dot(36, 163, 3.5, 4, 0xf1d3ff)
      back()
    }
    save()
    at(0, 179)
    M(-18, -7)
    B(-19, 7, -6, -3, -7, -20)
    B(-3, -15, 2, -11, 4, -5)
    B(7, -13, 6, -20, 6, -22)
    B(34, 6, 15, 18, 2, 18)
    B(-10, 19, -24, 12, -18, -7)
    fill(0x78ffda)
    back()
  }
  function glove(open: boolean, spread: number) {
    if (!open) {
      oval(0, 0, 22, 21)
      grad(0xc0ffe7, 0x60cdbb, -14, 22)
      paint(4.7)
      M(-17, -9)
      B(-9, -18, 1, -12, -3, -3)
      rule(3.7, 0x338e92)
      return
    }
    // Four independently fanning fingers plus palm. Do the outline in one pass.
    for (let pass = 0; pass < 2; pass++) {
      const c = pass ? 0x94f1d4 : ink
      const pad = pass ? 0 : 9
      dot(0, 0, 19 + pad / 2, 19 + pad / 2, c)
      for (let j = -2; j <= 1; j++) {
        const a = (j + 0.32) * (0.47 + 0.1 * spread) - (j === -2 ? 0.33 : 0),
          len = j === -2 ? 25 : j === 0 ? 37 : 31
        M(0, -2)
        L(sin(a) * len, -cos(a) * len)
        rule(14 + pad, c)
      }
    }
    M(-9, -5)
    B(-1, -9, 3, -4, 4, -1)
    rule(3, 0x47bcad)
  }
  function antenna(k: number) {
    save()
    size(k, 1)
    const lean = 6 * sin((tau * 8 * t) / period + 0.6 * k)
    const x = 88 + lean + (comic ? 32 : 38) * spring + 10 * cry - 9 * shock,
      y =
        (comic ? -174 : -180) +
        5 * cos((tau * 6 * t) / period + 0.68 * k) +
        15 * spring +
        12 * cry +
        6 * dead +
        5 * air
    for (let n = 0; n < 2; n++) {
      M(49, -105)
      B(50, -134, 55 + lean + 20 * spring, y + 13, x, y)
      rule(n ? 12 : 21, n ? 0x97f4d5 : ink)
    }
    star(x, y, 29 + 2 * sin(((4 * pi * t) / period) * 7) + 2 * air, lean * 0.026 + 0.2 * spring + 0.13, true)
    back()
  }
  function skull() {
    for (const k of sides) {
      save()
      size(k, 1)
      M(149, -10)
      B(173, -6, 214, -34, 218, -25)
      B(221, -18, 201, 36, 162, 43)
      Z()
      grad(skin(0xcaffed, 0xeef494, 0xff7772), skin(0x3fa4b0, 0x6bb78a, 0x9f1140), -22, 44)
      paint(6)
      M(175, 13)
      L(205, -11)
      L(172, 27)
      fill(skin(0x439fad, 0x88bb47, 0xd63151))
      back()
    }
    M(0, -122)
    B(106, -122, 180, -67, 181, 18)
    B(182, 90, 93, 125, 0, 125)
    B(-93, 125, -182, 90, -181, 18)
    B(-180, -67, -106, -122, 0, -122)
    Z()
    const p = ctx.createRadialGradient(-45, -52, 10, -25, -73, 226)
    stop(p, 0, skin(0xc1ffe9, 0xeaff94, 0xff7648))
    stop(p, 0.71, skin(0x8ff3d7, 0xbbe970, 0xff3239))
    stop(p, 0.86, skin(0x70ddcc, 0x80cb70, 0xe90d42))
    stop(p, 1, skin(0x3285a5, 0x319192, 0x8c1344))
    ctx.fillStyle = p
    paint(6)
    M(-167, -24)
    B(-149, -83, -66, -118, 9, -115)
    rule(5, 0xebfff8, 0.76)
    M(172, -4)
    B(177, 34, 169, 52, 151, 66)
    rule(4, skin(0x7adfff, 0xc2ed63, 0xff9e4f), 0.87)
    for (const k of sides) {
      save()
      size(k, 1)
      light(119, 51, 41, 0xff799d, 0.28 + 0.52 * small)
      for (let j = 0; j < 3; j++) {
        dot(108 + 11 * j, 47 + 5 * (j % 2), 3.5 + small, 3.5 + small, 0xff7693)
      }
      back()
    }
  }

  return {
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
  }
}
