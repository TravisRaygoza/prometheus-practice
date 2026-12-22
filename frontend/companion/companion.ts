import './companion.css'
import { button, el, get, icon, modal, pressed, toast } from '../components/ui'
import { canvas, draw, player, reels, type Scene } from './player'
import { breaks, isBreak, type BreakName } from './downtime'
import { createCues } from './sound'

const modes = ['Expressive', 'Subtle', 'Hidden'] as const
type Mode = (typeof modes)[number]
const key = 'practice.companion.v1'
const names = Object.keys(reels) as Scene[]
export type Reaction = { scene: Scene; paragraph: number; requested?: true }
const comics = new Set<Scene>(['hands', 'furious', 'gag'])

// Estimate a short reading pause. A long answer or code sample must never
// keep a delayed expression queued for the next conversation.
function readingTime(paragraphs: HTMLElement[]) {
  const words = paragraphs.reduce((n, p) => n + (p.textContent?.match(/\S+/g)?.length ?? 0), 0)
  return Math.min(3600, words * 210)
}

export function companion(quiet: () => boolean) {
  let mode: Mode = 'Expressive',
    audible = false
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    if (modes.includes(saved?.mode)) mode = saved.mode
    audible = saved?.sound === true
  } catch {}
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const cues = createCues()
  const portrait = button('', open, 'alien-portrait')
  portrait.id = 'alienPortrait'
  portrait.setAttribute('aria-haspopup', 'dialog')
  let preview: ReturnType<typeof player> | undefined
  const canIdle = () => mode === 'Expressive' && !reduce.matches && !document.hidden && !quiet()
  const workspaceIdle = () => canIdle() && !preview
  const face = canvas(224)
  const actor = player(face, workspaceIdle)
  const thumbnail = canvas(112)
  const nav = get('assistant')
  nav.prepend(thumbnail)
  const small = player(thumbnail, workspaceIdle)
  const mark = icon('star')
  portrait.append(face, mark)
  const dialog = get<HTMLDialogElement>('dialog')
  let expanded = false,
    pending = false,
    sceneTimer = 0,
    lastJoke = -Infinity
  let speaking: HTMLElement | undefined
  function sync() {
    portrait.dataset.mode = mode
    nav.dataset.companion = mode
    portrait.title = portrait.ariaLabel =
      mode === 'Hidden' ? 'Show companion settings' : 'Prometheus · Reactions and settings'
    if (mode !== 'Expressive' || !audible || reduce.matches) cues.disable()
  }
  sync()
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ mode, sound: audible }))
    } catch {
      toast('This browser could not save your companion preference.')
    }
    sync()
  }
  function stopSequence() {
    clearTimeout(sceneTimer)
    sceneTimer = 0
    speaking?.removeAttribute('data-speaking')
    speaking = undefined
    if (!preview) cues.stop()
  }
  function reset() {
    stopSequence()
    actor.settle()
    small.settle()
  }
  const allowed = () => !document.hidden && !dialog.open && !quiet() && mode !== 'Hidden'
  function show(state: Scene | 'reply' | 'thinking', sound = false, speechMs = 0) {
    if (!allowed()) return
    stopSequence()
    const still = reduce.matches || mode === 'Subtle'
    const target = expanded ? actor : small
    target.play(state, still, false, speechMs)
    if (sound && !still && audible) cues.play(state)
  }
  function greet() {
    if (!pending && expanded) show('wave')
  }
  function thinking(value: boolean) {
    pending = value
    if (value && expanded) show('thinking')
    else if (face.dataset.pose === 'thinking') reset()
  }
  function delivered(row: HTMLElement, cuesForReply: Reaction[] = [], speechMs = 0) {
    pending = false
    if (!allowed() || !expanded) return reset()
    stopSequence()
    const paragraphs = Array.from(row.querySelectorAll<HTMLElement>('.chat-message-body > p'))
    const plan: Reaction[] = []
    const coolingDown = performance.now() - lastJoke <= 60000
    let hasComic = false
    if (Array.isArray(cuesForReply)) {
      for (const cue of cuesForReply.slice(0, 3)) {
        if (
          !cue ||
          !names.includes(cue.scene) ||
          !Number.isInteger(cue.paragraph) ||
          !paragraphs[cue.paragraph]
        )
          continue
        if (plan.length && cue.paragraph <= plan[plan.length - 1].paragraph) continue
        if (comics.has(cue.scene)) {
          // Only a server-confirmed request can repeat a gag during cooldown.
          if (hasComic || (coolingDown && cue.requested !== true)) continue
          hasComic = true
        }
        plan.push(cue)
      }
    }
    if (!plan.length || mode === 'Subtle' || reduce.matches) {
      show(plan[0]?.scene ?? 'reply', false, speechMs)
      return
    }
    function perform(index: number) {
      sceneTimer = 0
      if (pending || !expanded || !allowed() || !row.isConnected || mode !== 'Expressive' || reduce.matches)
        return
      const { scene, paragraph } = plan[index]
      // A long example may still be typing ahead of this line.
      if (paragraphs[paragraph].hidden) {
        sceneTimer = window.setTimeout(() => perform(index), 60)
        return
      }
      if (comics.has(scene)) lastJoke = performance.now()
      show(scene, true)
      speaking = paragraphs[paragraph]
      speaking.setAttribute('data-speaking', '')
      const next = plan[index + 1]
      const duration = reels[scene][2] * 1000
      sceneTimer = window.setTimeout(
        () => {
          sceneTimer = 0
          speaking?.removeAttribute('data-speaking')
          speaking = undefined
          if (next) perform(index + 1)
        },
        next ? Math.max(duration, readingTime(paragraphs.slice(paragraph, next.paragraph))) : duration,
      )
    }
    const delay = readingTime(paragraphs.slice(0, plan[0].paragraph))
    if (!delay) return perform(0)
    show('reply')
    sceneTimer = window.setTimeout(() => perform(0), delay)
  }
  function changeVisibility(opened: boolean) {
    if (expanded === opened) return
    expanded = opened
    reset()
    if (pending) thinking(true)
    else greet()
  }
  function open() {
    if (dialog.open) return
    const body = el('section', 'alien-controls')
    body.id = 'alienControls'
    const options = el('div', 'alien-modes')
    options.role = 'group'
    options.ariaLabel = 'Companion behavior'
    const help = el('p', 'alien-help')
    const stage = el('div', 'alien-stage')
    const big = canvas(496)
    const caption = el('div', 'alien-caption', 'Choose a reaction')
    const replay = button('', () => play(current), 'alien-replay', 'play')
    replay.ariaLabel = replay.title = 'Replay reaction'
    stage.append(big, caption, replay)
    const gallery = el('div', 'alien-scenes')
    gallery.role = 'group'
    gallery.ariaLabel = 'Preview a reaction'
    const playerView = player(big, canIdle, caption)
    preview = playerView
    cues.stop()
    reset()
    const activities = el('div', 'alien-activities')
    activities.role = 'group'
    activities.ariaLabel = 'Preview idle activities'
    let current: Scene | BreakName = 'wave'
    const sound = button(
      '',
      async () => {
        audible = !audible
        save()
        syncOptions()
        if (audible) {
          if (await cues.enable()) {
            if (dialog.open && preview === playerView && audible) play(current)
          } else if (audible) {
            audible = false
            save()
            syncOptions()
            help.textContent = 'Sound unavailable in this browser.'
          }
        }
      },
      'small',
    )
    sound.id = 'alienSound'
    function syncOptions() {
      for (const b of options.querySelectorAll('button')) pressed(b, b.textContent === mode)
      sound.textContent = audible ? 'Sound on' : 'Sound off'
      sound.disabled = mode !== 'Expressive' || reduce.matches
      pressed(sound, audible && !sound.disabled)
      help.textContent = reduce.matches
        ? 'Reduced motion is on. Previews show still poses.'
        : mode === 'Hidden'
          ? 'Hidden in the workspace. You can still preview reactions here.'
          : mode === 'Subtle'
            ? 'Still expressions in chat. Preview any animation here.'
            : 'Preview a break or replay an expression.'
    }
    function play(scene: Scene | BreakName) {
      current = scene
      for (const b of gallery.querySelectorAll('button')) pressed(b, b.dataset.scene === scene)
      for (const b of activities.querySelectorAll('button')) pressed(b, b.dataset.break === scene)
      cues.stop()
      playerView.play(scene, reduce.matches, true)
      if (!isBreak(scene) && mode === 'Expressive' && audible && !reduce.matches) {
        void cues.enable().then((ok) => {
          if (
            ok &&
            preview === playerView &&
            dialog.open &&
            big.dataset.pose === scene &&
            audible &&
            mode === 'Expressive' &&
            !reduce.matches &&
            !document.hidden
          )
            cues.play(scene)
        })
      }
    }
    for (const val of modes) {
      const b = button(val, () => {
        mode = val
        save()
        syncOptions()
        unlock()
        playerView.settle()
        for (const b of body.querySelectorAll<HTMLButtonElement>('[data-scene], [data-break]'))
          pressed(b, false)
        caption.textContent = 'Choose a reaction'
      })
      options.append(b)
    }
    for (const scene of names) {
      const b = button(reels[scene][0], () => play(scene), 'alien-pick')
      if (comics.has(scene)) b.classList.add('comic')
      b.dataset.scene = scene
      const thumb = canvas(112)
      draw(thumb, scene, 0, true)
      b.prepend(thumb)
      gallery.append(b)
    }
    for (const key of Object.keys(breaks) as BreakName[]) {
      const b = button(breaks[key][0], () => play(key), 'alien-break')
      b.dataset.break = key
      const thumb = canvas(112)
      draw(thumb, key, 0, true)
      b.prepend(thumb)
      activities.append(b)
    }
    const bar = el('div', 'alien-bar')
    bar.append(options, sound)
    body.append(bar, help, stage, activities, gallery)
    syncOptions()
    modal('Prometheus reactions', body)
    play(current)
    reduce.addEventListener('change', syncOptions)
    dialog.addEventListener(
      'close',
      () => {
        reduce.removeEventListener('change', syncOptions)
        playerView.dispose()
        preview = undefined
        cues.stop()
        reset()
        if (pending) thinking(true)
      },
      { once: true },
    )
  }
  // The browser may require a new gesture after a reload.
  const unlock = () => {
    if (audible && mode === 'Expressive' && !reduce.matches && !quiet()) void cues.enable()
  }
  document.addEventListener('pointerdown', unlock, { once: true })
  document.addEventListener('keydown', unlock, { once: true })
  function interrupt() {
    preview?.settle()
    cues.stop()
    reset()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt()
    else {
      preview?.settle()
      reset()
      if (pending) thinking(true)
    }
  })
  window.addEventListener('pagehide', interrupt)
  reduce.addEventListener('change', () => {
    interrupt()
    sync()
  })
  return {
    portrait,
    greet,
    thinking,
    delivered,
    cancelSequence() {
      if (sceneTimer) reset()
    },
    reset,
    changeVisibility,
    win: () => {
      if (!pending) show('cheer', true)
    },
  }
}
