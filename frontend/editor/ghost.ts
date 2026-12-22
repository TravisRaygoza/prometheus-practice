import './ghost.css'
import { openAdaptation, type Reference, type GhostRequest } from './ghost/adapt'
import { Facet, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Highlighter } from '@lezer/highlight'
import { button, el, pressed, toast } from '../components/ui'
import {
  ghostGuideField,
  ghostLayer,
  ghostTheme,
  matchedBeyondStarter,
  prepareGhostGuide,
  referenceNode,
  setGhostDisplay,
  showGhostGuide,
  type DisplayMode,
  type Guide,
  type Guidance,
} from './ghost/ghost-view.js'

const colors = Facet.define<Highlighter>()
const observe = new WeakMap<EditorView, (guide: Guidance) => void>()
export const ghostExtensions = (palette: Highlighter) => [
  colors.of(palette),
  ghostGuideField,
  ghostTheme,
  ghostLayer,
  EditorView.updateListener.of((update) => {
    const current = update.state.field(ghostGuideField)
    if (current !== update.startState.field(ghostGuideField)) observe.get(update.view)?.(current)
  }),
]

// Assistance is requested explicitly. Only presentation preferences survive a task switch.
// Neither the guide nor its matches participate in draft saving, tutor evidence or grading.
export function mountGhost(
  view: EditorView,
  trigger: HTMLButtonElement,
  load: () => Promise<Reference[]>,
  adapt: (request: GhostRequest) => void,
) {
  const parent = view.dom.parentElement!
  const tools = el('div', 'ghostTools')
  tools.id = 'ghostTools'
  tools.role = 'group'
  tools.ariaLabel = 'Ghost Code guidance'
  tools.hidden = true
  parent.before(tools)
  trigger.setAttribute('aria-controls', tools.id)
  const select = (id: string, label: string, values: string[]) => {
    const field = el('select')
    field.id = id
    field.ariaLabel = label
    for (const name of values) field.add(new Option(name))
    return field
  }
  const source = select('ghostSource', 'Reference solution', [])
  const levels = select('ghostLevel', 'Amount of guidance', ['Full', 'Partial', 'Skeleton', 'Comments'])
  const mode = select('ghostDisplay', 'Guide position', ['Inline', 'Beside'])
  const hide = button(
    '',
    () => {
      reset()
      view.focus()
    },
    'small',
    'x',
  )
  hide.ariaLabel = hide.title = 'Hide Ghost Code'
  const adaptButton = button('Adapt', () => adaptGuide(), 'small', 'star')
  adaptButton.id = 'adaptGhost'
  adaptButton.title = 'Try a matched reference or ask Prometheus to adapt the guide'
  tools.append(source, levels, mode, adaptButton, hide)
  const notice = el('div', 'ghostNotice')
  notice.role = 'status'
  notice.hidden = true
  tools.after(notice)
  const pane = el('section', 'ghostPanel')
  pane.ariaLabel = 'Read-only Python guidance'
  const rail = el('div', 'ghostSteps')
  rail.tabIndex = 0
  rail.role = 'region'
  rail.ariaLabel = 'Matched steps are dimmed. The next reference step is highlighted.'
  const track = el('input')
  track.type = 'checkbox'
  const check = el('label')
  check.append(track, ' Follow')
  check.title = 'Keep the next unmatched step in view'
  const jump = button('Next step', () => follow(), 'small', 'down')
  jump.title = 'Scroll the reference to the next unmatched step'
  const heading = el('div', 'ghostHeading')
  heading.append(el('span', '', 'Guide'), check, jump)
  pane.append(heading, rail)
  const divider = el('div', 'ghostDivider')
  divider.tabIndex = 0
  divider.role = 'separator'
  divider.ariaOrientation = 'vertical'
  divider.ariaLabel = 'Editor width'
  divider.ariaValueMin = '46'
  divider.ariaValueMax = '66'
  pane.hidden = divider.hidden = true
  parent.append(divider, pane)
  let width = 60
  function setWidth(amount: number) {
    width = Math.min(66, Math.max(46, Math.round(amount)))
    parent.style.setProperty('--ghost-width', width + '%')
    divider.ariaValueNow = String(width)
  }
  const preference = 'practice.ghost.v1'
  try {
    const saved = JSON.parse(localStorage.getItem(preference) || 'null')
    if (saved) {
      if ([0, 1, 2, 3].includes(saved.level)) levels.selectedIndex = saved.level
      if (saved.beside === true) mode.selectedIndex = 1
      if (Number.isFinite(saved.width)) width = saved.width
      track.checked = saved.follow === true
    }
  } catch {}
  setWidth(width)
  function persist() {
    try {
      localStorage.setItem(
        preference,
        JSON.stringify({
          level: levels.selectedIndex,
          beside: mode.selectedIndex === 1,
          width,
          follow: track.checked,
        }),
      )
    } catch {}
  }
  divider.onpointerdown = (e) => divider.setPointerCapture(e.pointerId)
  divider.onpointermove = (e) => {
    if (!divider.hasPointerCapture(e.pointerId)) return
    const rect = parent.getBoundingClientRect()
    if (rect.width) setWidth(((e.clientX - rect.left) * 100) / rect.width)
  }
  divider.onlostpointercapture = persist
  divider.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    setWidth(e.key === 'Home' ? 46 : e.key === 'End' ? 66 : width + (e.key === 'ArrowLeft' ? -2 : 2))
    persist()
  }
  const nodes = new Map<number, HTMLDivElement>()
  let current: HTMLDivElement | undefined
  function follow(force = true) {
    if (!current || !current.isConnected || pane.hidden) return
    const { offsetTop: top, offsetHeight: h } = current
    if (force || top < rail.scrollTop || top + h > rail.scrollTop + rail.clientHeight)
      rail.scrollTop = Math.max(0, top - rail.clientHeight * 0.25)
  }
  track.onchange = () => {
    persist()
    if (track.checked) follow()
  }
  // Resizing or folding the results pane can push the cursor and next step
  // out of a small viewport. Move only on a real size change, never per key.
  const resize = new ResizeObserver(() => {
    if (tools.hidden || !parent.clientHeight) return
    follow(false)
    const pos = view.state.selection.main.head
    const caret = view.coordsAtPos(pos)
    const bounds = view.scrollDOM.getBoundingClientRect()
    if (!caret || caret.top < bounds.top || caret.bottom > bounds.bottom) {
      view.dispatch({
        effects: EditorView.scrollIntoView(pos),
        annotations: Transaction.addToHistory.of(false),
      })
    }
  })
  let lastGuide: Guide | null = null
  observe.set(view, (field) => {
    const changed = lastGuide !== field.guide
    lastGuide = field.guide
    const split = !!field.guide && field.mode === 'side' && !field.paused
    parent.classList.toggle('ghostSplit', split)
    divider.hidden = pane.hidden = !split
    if (notice.hidden === !!field.paused) {
      notice.hidden = !field.paused
      notice.textContent = field.paused
        ? 'Guidance paused. This draft is too long or deeply nested to trace.'
        : ''
    }
    if (changed || !split) {
      nodes.clear()
      current = undefined
      rail.replaceChildren()
    }
    if (!split) return
    const entries = field.referenceRows
    const next =
      entries.find((s) => !s.done && (s.row.goal !== 'comment' || !s.row.original)) ||
      entries.find((s) => !s.done)
    const keep = new Set<number>()
    for (const [index, item] of entries.entries()) {
      const { row, done } = item
      keep.add(row.index)
      let line = nodes.get(row.index)
      if (!line || line.textContent !== row.text) {
        const node = referenceNode(document, row, 0)
        node.className = 'ghostStep'
        node.removeAttribute('data-ghost-line')
        node.dataset.kind = row.original ? 'code' : 'hint'
        line?.replaceWith(node)
        line = node
        nodes.set(row.index, line)
      }
      line.dataset.state = done ? 'matched' : item === next ? 'next' : 'later'
      if (item === next) line.setAttribute('aria-current', 'step')
      else line.removeAttribute('aria-current')
      if (rail.children[index] !== line) rail.insertBefore(line, rail.children[index] || null)
    }
    for (const [key, line] of nodes)
      if (!keep.has(key)) {
        line.remove()
        nodes.delete(key)
      }
    const previous = current
    current = next ? nodes.get(next.row.index) : undefined
    jump.disabled = !current
    if (changed || !previous || (track.checked && previous !== current))
      requestAnimationFrame(() => follow(false))
  })

  let refs: Reference[] = []
  let loading = false,
    generation = 0
  function update(guide: Guide | null) {
    const display: DisplayMode = mode.selectedIndex === 1 ? 'side' : 'inline'
    view.dispatch({
      effects: [showGhostGuide.of(guide), setGhostDisplay.of(display), view.scrollSnapshot()],
      annotations: Transaction.addToHistory.of(false),
    })
  }
  function status(active: boolean) {
    pressed(trigger, active)
    trigger.setAttribute('aria-expanded', String(active))
    trigger.setAttribute('aria-busy', String(loading))
    trigger.title = loading
      ? 'Cancel loading guidance'
      : active
        ? 'Hide Ghost Code'
        : 'Show Ghost Code · counts as assistance'
  }
  function reset() {
    generation++
    loading = false
    refs = []
    source.replaceChildren()
    source.title = ''
    resize.disconnect()
    tools.hidden = true
    if (view.state.field(ghostGuideField).guide) update(null)
    status(false)
  }
  function compile(ref: Reference, level = levels.selectedIndex + 1) {
    if (!ref?.code.trim() || ref.code.trim() === ref.starter?.trim()) return null
    // String and tuple operator membership coincide only on the RPN token contracts.
    const rpnEntry =
      ref.problemId === 'junli:83:classic'
        ? 'evalRPN'
        : ref.problemId === 'junli:83:real-world'
          ? 'evaluate_formula'
          : undefined
    try {
      return prepareGhostGuide(
        { level, source: ref.code, starter: ref.starter, rpnEntry },
        view.state.facet(colors)[0],
      )
    } catch {
      return null
    }
  }
  let selected = 0
  function display(initial = false) {
    const choice = source.selectedIndex
    let index = choice
    let guide = compile(refs[index])
    while (initial && !guide && index + 1 < refs.length) guide = compile(refs[++index])
    if (!guide) {
      if (initial) reset()
      else source.selectedIndex = selected
      toast('This reference could not be traced. Try a shorter, complete Python solution.')
      return
    }
    if (index !== choice)
      toast('The saved draft could not be traced. Showing the next available reference.')
    generation++
    selected = source.selectedIndex = index
    tools.classList.toggle('aiGuide', !!refs[index].turnId)
    source.title = source.value
    tools.hidden = false
    status(true)
    update(guide)
    resize.observe(view.scrollDOM)
    persist()
  }
  source.onchange = levels.onchange = () => display()
  mode.onchange = () => {
    update(view.state.field(ghostGuideField).guide)
    persist()
  }
  status(false)
  trigger.onclick = async () => {
    if (loading || !tools.hidden) {
      reset()
      view.focus()
      return
    }
    if (document.body.matches('.independent,.protectedExam,.retry-elsewhere,.discussing')) return
    const turn = ++generation
    loading = true
    status(false)
    try {
      const choices = await load()
      if (turn !== generation) return
      loading = false
      if (
        !choices.length ||
        document.body.matches('.independent,.protectedExam,.retry-elsewhere,.discussing')
      ) {
        reset()
        return
      }
      refs = [...choices].sort((a, b) => Number(!!b.saved) - Number(!!a.saved))
      for (const ref of refs) source.add(new Option((ref.saved && !ref.archiveId ? 'Saved · ' : '') + ref.title))
      display(true)
      if (document.activeElement === trigger) view.focus()
    } catch (error) {
      if (turn === generation) {
        reset()
        toast(error instanceof Error ? error.message : 'Unable to load guidance.')
      }
    }
  }
  const available = () =>
    !loading &&
    !tools.hidden &&
    !!refs[selected] &&
    !document.body.matches('.independent,.protectedExam,.retry-elsewhere,.discussing')
  function adaptGuide() {
    if (!available()) return
    const ticket = generation
    const state = view.state
    if (state.doc.length > 24000) return toast('Try a shorter draft before adapting the guide.')
    openAdaptation({
      choices: refs,
      selected,
      level: levels.value,
      draft: state.doc.toString(),
      current: () => ticket === generation && available() && view.state.doc === state.doc,
      fit: (ref) => {
        try {
          const guide = compile(ref, 1)
          return guide ? matchedBeyondStarter(guide, state.doc, ref.starter || '', state.tabSize) : 0
        } catch {
          return 0
        }
      },
      pick: (index) => {
        source.selectedIndex = index
        display()
        view.focus()
      },
      ask: adapt,
    })
  }
  function useProposal(code: string, turnId: string) {
    if (!available()) {
      toast('Show Ghost Code first, then choose Use as ghost.')
      return false
    }
    const original = refs[selected]
    const candidate: Reference = {
      title: 'AI · untested',
      code,
      turnId,
      starter: original.starter,
      problemId: original.problemId,
    }
    if (!compile(candidate)) {
      toast('This proposal could not be traced. Your guide is unchanged.')
      return false
    }
    let index = refs.findIndex((r) => !r.saved && !r.turnId && r.code.trim() === code.trim())
    if (index < 0) {
      index = refs.findIndex((r) => r.turnId)
      if (index < 0) {
        index = refs.length
        source.add(new Option(candidate.title))
      }
      refs[index] = candidate
    }
    source.selectedIndex = index
    display()
    view.focus()
    toast(
      refs[index].turnId
        ? 'AI guide · untested. Your code is unchanged.'
        : 'Matches a tested library solution. Your code is unchanged.',
    )
    return true
  }
  // Make the new copy selectable without changing the guide being traced.
  function addSaved(title: string, code: string) {
    if (!available() || !code.trim() || code === refs[selected].starter) return
    if (refs.some((r) => r.saved && !r.archiveId && r.title === title && r.code === code)) return
    const { problemId, starter } = refs[selected]
    refs.unshift({ title, code, problemId, starter, saved: true })
    source.add(new Option('Saved · ' + title), 0)
    source.selectedIndex = ++selected
  }
  return { reset, useProposal, addSaved }
}
