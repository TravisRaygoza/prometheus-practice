import './panel.css'
import { ApiError, type Problem } from '../components/practice'
import { button, el, icon, modal, pressed, toast } from '../components/ui'
import { dateLabel } from '../components/lesson'
import { brief, steps, clarifications, readRehearsal, type Clarification, type Rehearsal } from './reviewer'

interface Hooks {
  changed: () => void
  save: (code: string) => Promise<void>
  restart: () => void
  openCoding: () => void
  exit: () => void
  ask: (text: string) => void
}

function control(id: string, name: string, fn: () => void, style = '', glyph?: string) {
  const action = button(name, fn, style, glyph)
  action.id = 'interview' + id
  return action
}

function writtenText(data: Rehearsal) {
  return steps.map((s) => s.criterion + '\n' + data[s.key]).join('\n\n')
}

function pastSessions(problem: Problem) {
  const list = el('div', 'iv-history')
  const sessions = problem.history.filter((item) => item.action === 'reset')
  if (!sessions.length)
    list.append(
      el(
        'p',
        'muted',
        'New rehearsal archives the answers you’re working on. Your current answers save as you type.',
      ),
    )
  for (const session of sessions) {
    const row = el('details')
    row.append(el('summary', '', dateLabel(session.createdAt) + (session.assisted ? ' · Assisted' : '')))
    try {
      const data = readRehearsal(session.code)
      for (const step of steps) {
        const name = step.criterion + (data.review.includes(step.key) ? ' · Self-checked' : '')
        row.append(el('h3', '', name), el('p', '', data[step.key] || 'No answer recorded.'))
      }
    } catch {
      row.append(el('pre', '', session.code))
    }
    list.append(row)
  }
  modal('Previous rehearsals', list)
}

export function mountInterview(root: HTMLElement, problem: Problem, hooks: Hooks) {
  const data = readRehearsal(problem.draft.code)
  let disposed = false,
    timer = 0,
    activeSave: Promise<void> | undefined
  let committed = JSON.stringify(data)
  let selected = data.clarified.at(-1)
  const header = el('div', 'iv-bar')
  const status = el('span', 'iv-saved', 'Saved')
  status.id = 'interviewStatus'
  status.dataset.state = 'saved'
  status.role = 'status'
  const notice = el('div', 'iv-notice')
  notice.hidden = true
  notice.role = 'alert'
  const body = el('div', 'iv-sections')
  const right = el('section', 'iv-work')
  right.ariaLabel = 'Interview rehearsal'
  const section = el('div', 'iv-step')
  const controls = el('div', 'iv-actions')
  const progress = el('div', 'iv-progress')
  progress.role = 'group'
  progress.ariaLabel = 'Rehearsal steps'
  const tabs = [...steps.map((s) => s.name), 'Debrief'].map((name, index) => {
    const tab = button('', () => move(index))
    tab.dataset.interviewStep = String(index)
    tab.append(el('span', '', String(index + 1)), el('span', '', name))
    return tab
  })
  progress.append(...tabs)

  function dirty() {
    return committed !== JSON.stringify(data)
  }
  function pending() {
    hooks.changed()
    status.textContent = 'Saving…'
    status.dataset.state = 'pending'
    clearTimeout(timer)
    timer = window.setTimeout(() => flush().catch(() => {}), 300)
  }
  async function copy() {
    const text = writtenText(data)
    try {
      await navigator.clipboard.writeText(text)
      toast('Answers copied')
    } catch {
      const content = el('textarea', 'iv-copy')
      content.readOnly = true
      content.ariaLabel = 'Rehearsal answers'
      content.value = text
      modal('Copy your answers', content)
      content.select()
    }
  }
  async function commit() {
    try {
      while (dirty()) {
        const snapshot = JSON.stringify(data)
        await hooks.save(snapshot)
        committed = snapshot
      }
      if (disposed) return
      notice.hidden = true
      status.textContent = 'Saved'
      status.dataset.state = 'saved'
    } catch (e) {
      if (disposed) throw e
      status.textContent = 'Unsaved'
      status.dataset.state = 'failed'
      const conflict = e instanceof ApiError && e.status === 409
      const reason = conflict
        ? 'Another window changed this rehearsal. Copy your answers before reloading.'
        : (e instanceof Error ? e.message : 'Could not save.') + ' Keep this window open and retry.'
      notice.replaceChildren(el('span', '', reason), button('Copy answers', copy, 'small', 'copy'))
      if (!conflict) notice.append(button('Retry', () => flush().catch(() => {}), 'small', 'reset'))
      notice.hidden = false
      throw e
    }
  }
  async function flush(): Promise<void> {
    clearTimeout(timer)
    if (!activeSave && dirty())
      activeSave = commit().finally(() => {
        activeSave = undefined
      })
    await activeSave
    if (dirty()) return flush()
  }
  function visibility() {
    if (document.hidden && dirty()) flush().catch(() => {})
  }
  function unload(e: BeforeUnloadEvent) {
    if (dirty() || activeSave) {
      e.preventDefault()
      e.returnValue = true
    }
  }
  window.addEventListener('beforeunload', unload)
  document.addEventListener('visibilitychange', visibility)
  function dispose() {
    disposed = true
    clearTimeout(timer)
    window.removeEventListener('beforeunload', unload)
    document.removeEventListener('visibilitychange', visibility)
    root.replaceChildren()
  }

  const exit = control('Exit', 'Back to practice', hooks.exit, 'small', 'left')
  exit.title = 'Pause this rehearsal and go back to practice'
  const history = control('History', 'History', () => pastSessions(problem), 'small', 'clock')
  const restart = control('Restart', 'New rehearsal', hooks.restart, 'small', 'reset')
  restart.title = 'Save these answers to History and start again'
  header.append(exit, el('div', 'spacer'), status, history, restart)
  right.append(progress, section, controls)
  body.append(brief(problem), right)
  root.replaceChildren(header, notice, body)

  function prompts() {
    const block = el('div', 'iv-questions')
    const questions = el('div', 'iv-options')
    const reply = el('div', 'iv-reply')
    reply.id = 'interviewReply'
    reply.setAttribute('aria-live', 'polite')
    const actions = clarifications.map((c) => {
      const item = button(c.short, () => pick(c), 'small')
      item.title = item.ariaLabel = c.question
      item.dataset.clarify = c.id
      return item
    })
    function display() {
      const current = clarifications.find((c) => c.id === selected)
      actions.forEach((item) => pressed(item, item.dataset.clarify === current?.id))
      reply.hidden = !current
      if (current) reply.replaceChildren(el('strong', '', current.question), el('p', '', current.answer))
    }
    function pick(c: Clarification) {
      selected = c.id
      if (!data.clarified.includes(c.id)) {
        data.clarified.push(c.id)
        pending()
      }
      display()
    }
    display()
    questions.append(...actions)
    block.append(el('small', '', 'Ask the interviewer · Practice replies'), questions, reply)
    return block
  }

  function ask() {
    const question =
      steps[data.step]?.follow ??
      'Review my interview answers against the rehearsal criteria. Identify one specific gap or ask one follow-up question.'
    hooks.ask(question)
  }

  function response() {
    const step = steps[data.step]
    section.append(
      el('small', 'iv-kicker', 'Step ' + (data.step + 1) + ' of 5'),
      el('h2', '', step.title),
      el('p', 'iv-prompt', step.prompt),
    )
    if (!data.step) section.append(prompts())
    else if (data.clarified.length) {
      const notes = el('details', 'iv-notes')
      notes.append(el('summary', '', 'Interviewer replies'))
      for (const c of clarifications)
        if (data.clarified.includes(c.id)) notes.append(el('strong', '', c.question), el('p', '', c.answer))
      section.append(notes)
    }
    const answer = el('textarea')
    answer.id = 'interviewAnswer'
    answer.placeholder = step.placeholder
    answer.value = data[step.key]
    answer.maxLength = 2000
    const label = el('label', 'iv-label', 'Your answer')
    label.htmlFor = answer.id
    const count = el('small')
    function updateCount() {
      count.textContent = answer.value.length + ' / 2,000'
    }
    updateCount()
    label.append(count)
    answer.oninput = () => {
      data[step.key] = answer.value
      data.review = data.review.filter((id) => id !== step.key)
      updateCount()
      pending()
    }
    answer.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat) {
        e.preventDefault()
        e.stopPropagation()
        move(data.step + 1)
      }
    }
    section.append(label, answer)
  }

  function debrief() {
    const review = el('div')
    review.id = 'interviewReview'
    section.append(
      el('small', 'iv-kicker', 'Step 5 of 5'),
      el('h2', '', 'Debrief'),
      el(
        'p',
        'iv-prompt',
        'Review your own answers. Check each point you can defend. This rehearsal is ungraded.',
      ),
    )
    for (const [index, step] of steps.entries()) {
      const value = data[step.key].trim()
      const item = el('section', 'iv-criterion')
      const heading = el('div', 'row')
      heading.append(
        el('h3', '', step.criterion),
        el('div', 'spacer'),
        button(value ? 'Edit' : 'Answer', () => move(index), 'small', 'left'),
      )
      item.append(
        heading,
        el('p', 'iv-quote', value || 'You haven’t answered this question yet.'),
        el('p', '', step.check),
      )
      const check = el('input')
      check.type = 'checkbox'
      check.dataset.review = step.key
      check.checked = data.review.includes(step.key)
      check.disabled = !value
      check.onchange = () => {
        data.review = data.review.filter((key) => key !== step.key)
        if (check.checked) data.review.push(step.key)
        pending()
      }
      const label = el('label')
      label.append(check, 'I covered this')
      item.append(label)
      review.append(item)
    }
    const nextTask = el('div', 'iv-transfer')
    nextTask.append(
      el('p', '', 'Want to write Python? Try a similar ordering problem about bids.'),
      control('Coding', 'Practice the pattern', hooks.openCoding, 'primary'),
    )
    section.append(review, nextTask)
  }
  function draw() {
    tabs.forEach((tab, i) => {
      if (data.step === i) tab.setAttribute('aria-current', 'step')
      else tab.removeAttribute('aria-current')
    })
    section.replaceChildren()
    controls.replaceChildren()
    if (data.step === 4) debrief()
    else response()
    if (data.step) controls.append(control('Back', 'Back', () => move(data.step - 1), 'small', 'left'))
    const askButton = control('Ask', 'Ask Prometheus', ask, 'small')
    askButton.title = 'Prepare a question in chat'
    controls.append(askButton, el('div', 'spacer'))
    if (data.step < 4) {
      const next = control(
        'Next',
        data.step === 3 ? 'Review answers' : 'Next',
        () => move(data.step + 1),
        'primary',
      )
      next.append(icon('right'))
      next.title = 'Continue (⌘ Return)'
      controls.append(next)
    } else controls.append(control('Copy', 'Copy answers', copy, 'small', 'copy'))
  }
  function focus() {
    const target = section.querySelector<HTMLElement>('textarea') ?? tabs[data.step]
    target.focus({ preventScroll: true })
  }
  function move(i: number) {
    if (data.step !== i) {
      data.step = i
      pending()
      draw()
      right.scrollTop = 0
      body.scrollTop = right.offsetTop
    }
    focus()
  }
  draw()
  return { flush, focus, dispose }
}
