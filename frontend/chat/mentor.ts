import './mentor.css'
import { button, el, modal, toast } from '../components/ui'
import { request, type Problem } from '../components/practice'
import { codeBox } from '../components/lesson'

type Link = { id: string; problemId: string; title: string; reason: string }
type Plan = { choices: Link[]; back?: Link; observation: string; prompt: string }
type Preview = { revision: number; code: string; backup: string }
export type Coaching = {
  open: (target: string) => Promise<void>
  guide: (code: string, turnId: string) => void
  apply: (owner: Problem, previous: string, code: string) => Promise<void>
}
const scope = (p: Problem) => ({ problemId: p.id, revision: p.draft.revision, attemptId: p.attemptId })
const note = (e: unknown) => (e instanceof Error ? e.message : 'Reopen Prometheus and try again.')
const memoryKey = 'practice.mentor.route'
type Location = { target: string; origin: string; id: string }
function stored(): Location | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(memoryKey) || 'null') || undefined
  } catch {
    return
  }
}
function remember(route?: Location) {
  try {
    if (route) sessionStorage.setItem(memoryKey, JSON.stringify(route))
    else sessionStorage.removeItem(memoryKey)
  } catch {}
}

export function mentorTools(
  parent: HTMLElement,
  hooks: Coaching,
  problem: () => Problem,
  flush: () => Promise<void>,
  allowed: () => boolean,
  send: (message: string) => void,
  spanish: () => boolean,
) {
  const bar = el('div', 'mentorBar')
  const details = el('div', 'mentorCard')
  const shortcuts = el('div', 'mentorShortcuts')
  const planButton = button(
    'Coach me',
    () => {
      if (details.hidden) void plan()
      else clear()
    },
    'small',
  )
  planButton.id = 'mentorOpen'
  const editButton = button(
    'Suggest edit',
    () =>
      send(
        spanish()
          ? 'Corrige mi código. Propón la función completa en un bloque Python y conserva la firma.'
          : 'Suggest an edit to my draft. Give me the complete function in a single Python block. Preserve the starter signature.',
      ),
    'small',
  )
  editButton.id = 'mentorEdit'
  const returning = button('Back to my draft', () => void plan(undefined, 'back'), 'small', 'left')
  returning.id = 'returnDetour'
  shortcuts.append(planButton, editButton, returning)
  details.id = 'mentorGuide'
  details.hidden = true
  details.setAttribute('aria-live', 'polite')
  planButton.setAttribute('aria-controls', details.id)
  bar.append(shortcuts, details)
  parent.append(bar)
  let epoch = 0,
    locked = false
  function refresh() {
    const p = problem()
    bar.hidden = !allowed() || p.variant === 'discussion' || p.retry
    const route = stored()
    returning.hidden = route?.target !== p.id
    returning.title = returning.hidden ? '' : 'Return to ' + route?.origin
    editButton.hidden = !returning.hidden
    planButton.setAttribute('aria-expanded', String(!details.hidden))
  }
  function clear() {
    epoch++
    details.hidden = true
    details.replaceChildren()
    planButton.textContent = spanish() ? 'Guíame' : 'Coach me'
    editButton.textContent = spanish() ? 'Propón un cambio' : 'Suggest edit'
    returning.textContent = spanish() ? 'Volver al código' : 'Back to my draft'
    refresh()
  }
  const usable = (owner: Problem, token: number) =>
    token === epoch &&
    problem() === owner &&
    !owner.retry &&
    allowed() &&
    !document.body.classList.contains('retry-elsewhere')
  async function plan(number?: number, auto?: 'back' | 'open') {
    if (!allowed() || locked || problem().retry || problem().variant === 'discussion') return
    clear()
    const token = epoch,
      owner = problem()
    details.hidden = false
    details.textContent = 'Checking your draft and practice history…'
    refresh()
    try {
      await flush()
      if (!usable(owner, token)) return
      const ref = scope(owner)
      const info = await request<Plan>('/mentor/plan', { ...ref, number })
      if (!usable(owner, token)) return
      const follow = async (item: Link, back = false) => {
        if (locked || !usable(owner, token)) return
        locked = true
        try {
          await flush()
          if (!usable(owner, token)) return
          const link = await request<Link>(
            back ? '/mentor/return' : '/mentor/visit',
            back ? { ...ref, visit: item.id } : { ...ref, number, target: item.problemId },
          )
          if (!usable(owner, token)) return
          if (!back) remember({ target: link.problemId, origin: owner.title, id: link.id })
          await hooks.open(link.problemId)
          if (problem().id !== link.problemId)
            throw Error('Finish your current edit or run before switching problems.')
          if (back) {
            remember()
            toast(link.reason)
          } else toast('Your draft is saved. Return from Prometheus when ready.')
          refresh()
        } catch (e) {
          toast(note(e))
        } finally {
          locked = false
        }
      }
      if (auto === 'back' && info.back) return void follow(info.back, true)
      if (auto === 'back') {
        remember()
        refresh()
        details.textContent = 'There’s no open return path here. Your drafts are still in Problems.'
        return
      }
      if (auto === 'open' && info.choices.length) return void follow(info.choices[0])
      if (info.back) {
        remember({ target: owner.id, origin: info.back.title, id: info.back.id })
        refresh()
      }
      if (number && !info.choices.length) {
        details.textContent =
          'No other weekly exercise related to #' + number + '. Try Problems → Week map for a study card.'
        return
      }
      details.replaceChildren(
        el('small', '', 'Practice evidence'),
        el('p', '', info.observation),
        el('strong', '', info.prompt),
      )
      if (info.back) {
        const item = info.back
        const b = button('Return to ' + item.title, () => void follow(item, true), 'small', 'left')
        details.append(el('p', '', item.reason), b)
      }
      const help = el('div', 'mentorActions')
      help.append(
        button(
          'Talk through my plan',
          () =>
            send(
              spanish()
                ? 'Pregúntame primero cómo resolvería este problema, sin revelar la solución.'
                : 'Ask me one short question about the algorithm I would use. Wait for my plan.',
            ),
          'small',
        ),
        button(
          'One hint',
          () =>
            send(
              spanish()
                ? 'Dame una sola pista sobre el paso que me falta.'
                : 'Give me one clue about what my current code needs next. No solution.',
            ),
          'small',
        ),
      )
      details.append(help)
      if (info.choices.length) details.append(el('small', '', 'Try a related exercise · counts as help'))
      for (const option of info.choices) {
        const b = button('', () => void follow(option), 'mentorChoice')
        b.dataset.target = option.problemId
        b.append(el('strong', '', option.title), el('span', '', option.reason))
        details.append(b)
      }
    } catch (e) {
      if (usable(owner, token)) details.textContent = note(e)
    }
  }
  function localIntent(message: string): (() => void) | null {
    const text = message.trim().replace(/[.?!]+$/, '')
    const target = text.match(
      /^(?:please )?(?:take me to|let['’]s (?:go to|practice)|open|go to|visit|llévame a|abre)(?: (?:leetcode|lc|problem|question|el problema))?\s*#?([1-9]\d{0,4})$/i,
    )
    if (target) return () => void plan(Number(target[1]), 'open')
    if (
      /^(?:please )?(?:go back|take me back|back to my (?:draft|problem)|return to my (?:original )?(?:draft|problem)|volver|regresa|llévame de vuelta)$/i.test(
        text,
      )
    )
      return () => void plan(undefined, 'back')
    if (
      /^(?:show me (?:a |the )?(?:prerequisites?|related problems?|warm[- ]?ups?)|what should i practice next|coach me|guíame)$/i.test(
        text,
      )
    )
      return () => void plan()
    if (
      /^(?:take me to|open|start|let['’]s try) (?:the |a |an )?(?:prerequisite|warm[- ]?up|simpler (?:one|problem))$/i.test(
        text,
      )
    )
      return () => void plan(undefined, 'open')
    return null
  }
  async function preview(owner: Problem, revision: number, turnId: string, guide?: () => boolean) {
    const token = epoch
    const current = () => usable(owner, token) && owner.draft.revision === revision && (!guide || guide())
    if (!current()) return toast('Ask again about the current draft.')
    const data = { ...scope(owner), turnId }
    try {
      await flush()
      if (!current()) throw Error('Reopen your current draft before editing.')
      const source = owner.draft.code
      const next = await request<Preview>('/mentor/edit', { ...data, action: 'preview' })
      if (!current()) return
      if (guide) {
        hooks.guide(next.code, turnId)
        return
      }
      const box = el('div', 'mentorDiff')
      const d = modal('Review suggested edit', box)
      const columns = el('div', 'mentorColumns')
      for (const [name, code] of [
        ['Your code · r' + revision, source],
        ['Proposed · untested', next.code],
      ]) {
        const col = el('section')
        col.append(el('strong', '', name), codeBox(code))
        columns.append(col)
      }
      const status = el(
        'p',
        '',
        'Applying saves a copy in Review → Saved solutions. Use Undo to revert. Run the tests yourself.',
      )
      status.setAttribute('role', 'status')
      const apply = button(
        'Apply edit',
        async () => {
          apply.disabled = true
          try {
            if (!current()) throw Error('Draft changed. Review a fresh suggestion.')
            const confirmed = await request<Preview>('/mentor/edit', { ...data, action: 'prepare' })
            if (
              !current() ||
              confirmed.code !== next.code ||
              !confirmed.backup ||
              !d.open ||
              !box.isConnected
            )
              return
            d.close()
            await hooks.apply(owner, source, next.code)
            toast('Edit saved · Run to check it. Undo or restore the saved copy to revert.')
          } catch (e) {
            if (!d.open || !box.isConnected) toast(note(e))
            else {
              status.textContent = note(e)
              apply.disabled = false
            }
          }
        },
        'primary',
      )
      apply.id = 'applyTutorEdit'
      const actions = el('div', 'mentorActions')
      actions.append(
        button('Keep my code', () => d.close(), 'outline'),
        apply,
      )
      box.append(columns, status, actions)
    } catch (e) {
      toast(note(e))
    }
  }
  return {
    clear,
    refresh,
    plan,
    localIntent,
    afterReply(
      message: string,
      answer: string,
      turnId: string,
      owner: Problem,
      revision: number,
      row: HTMLElement,
      guide?: () => boolean,
    ) {
      if (/^```(?:python|py)?[ \t]*\n[\s\S]*?^[ \t]*def\s+\w+\s*\(/m.test(answer)) {
        if (guide || document.getElementById('ghostTools')?.hidden === false) {
          const use = button(
            'Use as ghost',
            () => void preview(owner, revision, turnId, guide ?? (() => true)),
            'small',
            'star',
          )
          use.classList.add('useGhost')
          row.append(use)
        }
        if (guide) return
        const b = button('Preview edit', () => void preview(owner, revision, turnId), 'small', 'panels')
        document.getElementById('previewTutorEdit')?.removeAttribute('id')
        b.id = 'previewTutorEdit'
        b.classList.add('previewTutorEdit')
        b.dataset.revision = String(revision)
        row.append(b)
      }
      if (guide) {
        row.append(
          el('small', 'chat-note', 'No complete Python guide. Your current reference is unchanged.'),
        )
        return
      }
      if (
        /\b(stuck|easier|simpler|confused|prerequisite|struggling|related problem|no entiendo|atascad[oa])\b/i.test(
          message,
        )
      ) {
        const b = button(
          'Try a related problem',
          () =>
            problem() === owner ? void plan() : toast('Return to that problem to see related exercises.'),
          'small',
          'right',
        )
        b.classList.add('tryRelated')
        row.append(b)
      }
    },
    submitted(passed: boolean) {
      if (allowed() && !problem().retry) {
        clear()
        planButton.textContent = passed ? 'Check my reasoning' : 'Review failure'
      }
    },
  }
}
