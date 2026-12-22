import { alien, ease, gold, ink, sides } from './rig'

// Origin at the middle of the binding. The reader's hands sit over the covers.
export function drawBook(ctx: CanvasRenderingContext2D, time: number): void {
  const { M, L, B, Z, fill, rule, grad, paint, dot, save, back, size, at, rot } = alien(ctx, {
    time,
    period: 10,
    spring: 0,
    small: 0,
    shock: 0,
    dead: 0,
  })
  save()
  ctx.beginPath()
  ctx.lineJoin = ctx.lineCap = 'round'

  // A loose bookmark swings from the lower edge.
  save()
  at(-64, 46)
  rot(0.17 * Math.sin(3.4 * time) + 0.11)
  M(-10, 0)
  L(-10, 48)
  L(0, 38)
  L(10, 48)
  L(10, 0)
  Z()
  fill(0xff4c70, 4)
  back()

  for (const side of sides) {
    save()
    size(side, 1)
    M(-1, -36)
    B(28, -65, 85, -56, 124, -67)
    L(126, -34)
    L(0, -21)
    Z()
    fill(0xfff6da, 5)
    M(6, -36)
    B(48, -59, 76, -49, 124, -60)
    rule(3, 0xd8a875)
    back()
  }

  // The free corner crosses first, the curved fold trails behind it.
  const turn = time < 5 ? time - 2.8 : time - 6.5
  if (turn > 0 && turn < 1) {
    const angle = Math.PI * ease(turn)
    const lift = Math.sin(angle)
    const x = 120 * Math.cos(angle)
    const y = -48 - 53 * lift
    const fold = 91 * Math.cos(angle - 0.72 * lift)
    M(0, -32)
    B(fold * 0.38, -58, fold, y - 14, x, y)
    L(x - 18 * lift, y + 76)
    L(0, -10)
    Z()
    grad(0xfffdf1, 0xf8c984, y, -37)
    paint(4)
  }

  for (const side of sides) {
    save()
    size(side, 1)
    ctx.transform(1, -0.15, 0, 1, 0, 0)
    M(0, -32)
    B(31, -41, 104, -32, 132, -36)
    L(134, 69)
    B(101, 73, 42, 63, 0, 69)
    Z()
    grad(side === 1 ? 0x29538d : 0x254579, 0x18204f, -36, 64)
    paint(6)
    for (const y of [-26, 58]) {
      M(14, y)
      L(121, y)
      rule(3, gold)
    }
    if (side === -1) {
      // A complete binary tree, with the root nearest the title's top edge.
      const nodes = [
        [61, -12],
        [38, 12],
        [84, 12],
        [25, 37],
        [50, 37],
        [72, 37],
        [97, 37],
      ]
      nodes.slice(1).forEach(([x, y], i) => {
        const [px, py] = nodes[Math.floor(i / 2)]
        M(px, py)
        L(x, y)
      })
      rule(5, 0xfff7dd)
      for (const [x, y] of nodes) dot(x, y, 9, 9, gold)
    } else {
      ctx.textAlign = 'center'
      ctx.font = '900 38px Arial, sans-serif'
      ctx.fillStyle = '#fffce6'
      ctx.fillText('ALGO', 61, 9, 93)
      ctx.font = '900 29px Arial, sans-serif'
      ctx.fillStyle = '#ffde58'
      ctx.fillText('RITHMS', 61, 41, 93)
    }
    back()
  }
  M(0, -32)
  L(0, 66)
  rule(13, ink)
  M(0, -29)
  L(0, 64)
  rule(6, 0x5e70b9)
  back()
}
