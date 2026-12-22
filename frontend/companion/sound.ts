// Mix just the requested reaction into one short, stoppable buffer. All times are local seconds.
function render(ctx: AudioContext, name: string) {
  const rate = 22050
  if (['idle', 'thinking', 'reply', 'replies'].includes(name)) return
  const seconds = name === 'gag' ? 5 : name === 'furious' ? 6 : name === 'hands' ? 9 : 1.5
  const buffer = ctx.createBuffer(2, rate * seconds, rate)
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  const { sin, exp, PI } = Math

  function note(
    at: number,
    duration: number,
    pitch: number[],
    gain: number,
    pan = 0,
    decay = 0.7,
    vibrato = 0.017,
    breath = 0.015,
  ) {
    const start = Math.round(at * rate)
    const count = Math.round(duration * rate)
    const angle = ((pan + 1) * PI) / 4
    const l = 0.38 * gain * Math.cos(angle)
    const r = 0.38 * gain * sin(angle)
    const attack = decay > 3 ? 0.003 : 0.016
    let phase = 0
    let noise = 0
    for (let i = 0; i < count; i++) {
      const t = i / rate
      const u = i / (count - 1)
      const x = u * (pitch.length - 1)
      const j = Math.floor(x)
      const hz = pitch[j] + ((pitch[j + 1] ?? pitch[j]) - pitch[j]) * (x - j)
      phase += ((2 * PI) / rate) * hz * (1 + vibrato * sin(t * 54))
      noise += 0.35 * (Math.random() * 2 - 1 - noise)
      const env = Math.min(1, t / attack, (duration - t) / 0.05) * exp(-decay * u)
      const voice = sin(phase) + 0.22 * sin(phase * 2) + 0.08 * sin(phase * 3)
      const sample = env * (voice + breath * noise)
      left[start + i] += l * sample
      right[start + i] += r * sample
    }
  }
  const pop = (at: number, hz: number, pan = 0, gain = 0.12) =>
    note(at, 0.16, [hz * 0.2, hz, hz * 1.12, hz], gain, pan, 4.9, 0.1)
  const thump = (at: number, hz: number, pan = 0, gain = 0.1) =>
    note(at, 0.14, [hz * 1.7, hz, hz, hz, hz], gain, pan, 6, 0, 0.38)
  const bell = (at: number, hz: number, pan = 0, gain = 0.065) =>
    note(at, 0.65, [hz], gain, pan, 4.4, 0.006, 0)

  switch (name) {
    case 'idea':
      pop(0.22, 566)
      bell(0.48, 1319, -0.18)
      bell(0.56, 1976, 0.18, 0.045)
      break
    case 'love':
      for (const at of [0.2, 0.75]) {
        thump(at, 150, -0.13, 0.07)
        thump(at + 0.12, 188, 0.13, 0.055)
      }
      bell(0.63, 988)
      break
    case 'laugh':
      for (const [i, pitch] of [528, 587, 494, 392].entries())
        note(0.24 + 0.22 * i, 0.18, [pitch * 0.82, pitch, pitch * 0.68], 0.105, 0.14 * (-1) ** i)
      break
    case 'gag':
      note(0.28, 0.19, [378, 535, 492, 450], 0.16, -0.11)
      note(0.49, 0.105, [507, 435, 420], 0.14)
      note(0.62, 0.285, [425, 395, 568, 712], 0.16, 0.11)
      note(1.36, 0.5, [170, 112, 182, 101, 95], 0.15, 0, 0.53, 0.14, 0.38)
      for (const [i, at] of [2.05, 2.64].entries()) {
        const pitch = [270, 560, 448, 177, 136, 117, 222].map((hz) => hz * (1 - i * 0.14))
        note(at, 0.35, pitch, 0.21, i * 0.26 - 0.13, 1.8, 0.11, 0.6)
        pop(at + 0.23, 308 + i * 57)
      }
      bell(3.65, 986, -0.19, 0.092)
      bell(3.75, 1479, 0.23)
      break
    case 'furious':
      for (const [i, at] of [0.35, 1.02, 1.68].entries()) {
        note(at, 0.26, [335, 421, 258, 226, 164], 0.175, 0, 0.7, 0.03, 0.14)
        thump(at, 101 + i * 6)
      }
      note(1.95, 1.16, [321, 411, 484, 614, 867, 884], 0.078, 0, -0.1, 0.03, 1.2)
      for (let i = 0; i < 7; i++) {
        thump(1.995 + 0.225 * i - 0.011 * i * i, 117 + i * 14, (-1) ** i * 0.18, 0.08)
      }
      thump(3.1, 83, 0, 0.26)
      for (const side of [-1, 1]) note(3.11, 0.75, [0], 0.1, side * 0.65, 3.86, 0, 2.6)
      note(3.7, 0.95, [617, 467, 398, 261, 180, 104], 0.13, 0.05, 0.84, 0.094, 0.2)
      bell(3.75, 1175, -0.31)
      bell(3.91, 1568, 0.3, 0.055)
      bell(4.14, 1318, -0.26, 0.046)
      break
    case 'hands':
      note(0.24, 0.21, [392, 523, 420], 0.147, -0.1)
      note(0.47, 0.16, [336, 417, 390], 0.161)
      note(0.65, 0.27, [398, 546, 574, 440], 0.15, 0.1)
      note(1.01, 0.28, [423, 518, 638, 704], 0.141, 0.05)
      for (const [i, side] of [-1, 1].entries()) {
        pop(1.92 + 0.23 * i, 688 + 156 * i, side * 0.24, 0.21)
        thump(2.64 + 0.24 * i, 218 + 45 * i, side * 0.41, 0.15)
        pop(2.69 + 0.24 * i, 479 + 50 * i, side * 0.41, 0.096)
        for (const [start, direction] of [
          [3.15, 1],
          [5.44, -1],
        ]) {
          for (let j = 0; j < 10; j++) {
            const step = direction * (j / 9 - 0.5)
            const hz = 288 + 72 * i + 41 * (-1) ** j
            thump(start + 0.118 * j + 0.052 * i, hz, side * (0.57 + 0.3 * step), 0.086 * (1 - 0.64 * step))
          }
        }
        const hz = 562 + 90 * i
        note(6.8 + 0.21 * i, 0.35, [hz * 0.34, hz, hz * 0.87, hz], 0.17, side * 0.27, 2.7, 0.16)
      }
      note(4.6, 0.32, [310, 287, 446, 703, 815], 0.18)
      bell(7.62, 784, -0.2, 0.099)
      bell(7.72, 1175, 0.2)
      break
    case 'wave':
      bell(0.16, 784, -0.15)
      bell(0.37, 988, 0.15)
      break
    case 'cheer':
      bell(0.06, 784)
      bell(0.2, 988)
      bell(0.36, 1175)
      break
    case 'cry':
      pop(0.29, 510, -0.18, 0.08)
      pop(0.8, 392, 0.18, 0.07)
      break
    case 'dizzy':
      bell(0.12, 1109, -0.35)
      bell(0.33, 831, 0.35)
      bell(0.56, 988, -0.35)
      break
    case 'surprise':
      pop(0.06, 840)
      break
    case 'pout':
      pop(0.13, 314)
      pop(0.43, 248)
      break
    case 'deadpan':
      pop(0.28, 196, 0, 0.09)
      break
    default:
      return
  }
  return buffer
}

export function createCues() {
  let context: AudioContext | undefined
  let active: AudioBufferSourceNode | undefined

  function stop() {
    if (!active) return
    active.stop()
    active.disconnect()
    active = undefined
  }

  function disable() {
    stop()
    void context?.close().catch(() => {})
    context = undefined
  }

  async function enable(): Promise<boolean> {
    if (typeof AudioContext === 'undefined') return false
    let ctx: AudioContext | undefined
    try {
      ctx = context ??= new AudioContext()
      if (ctx.state !== 'running') await ctx.resume()
      if (context === ctx && ctx.state === 'running') return true
    } catch {
      // Browser or device policy can prevent audio playback.
    }
    if (context === ctx) disable()
    return false
  }

  function play(name: string) {
    stop()
    if (context?.state !== 'running') return
    try {
      const buffer = render(context, name)
      if (!buffer) return
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => {
        if (active === source) active = undefined
        source.disconnect()
      }
      source.start()
      active = source
    } catch {
      // A device change or unavailable audio buffer must not interrupt a reaction.
      disable()
    }
  }

  return { enable, play, stop, disable }
}
