import './exam.css'
import { proofName } from '../components/variations'
import { runPython } from '../../execution/runner'
import { editor, preview } from '../editor/python'
import { button, el, icon, pressed } from '../components/ui'
import { displayValue, pythonValue } from '../components/lesson'
import type { Draft, Example } from '../components/practice'
import { steps } from '../interview/reviewer'
import { examAction, modes as labels, type Answer, type Exam, type Item } from './types'
const outcomes: Record<string, string> = {
  passed: 'Passed',
  failed: 'Failed',
  skipped: 'Skipped',
  unchecked: 'Unable to check',
  interview: 'Self-review',
}

function action(id: string, label: string, fn: () => void, css = 'outline', svg?: string) {
  const control = button(label, fn, css, svg)
  control.id = id
  return control
}

function plain(label: string, text: string) {
  const row = el('div', 'examField')
  row.append(el('small', '', label), el('pre', '', text))
  return row
}

function exampleFields(row: Example) {
  const box = el('div', 'examExample')
  if (typeof row.inputs?.call === 'string') {
    box.append(plain('Input', row.inputs.call), plain('Expected', String(row.expected)))
  } else {
    const entries = row.inputs ?? { nums: row.nums, target: row.target }
    for (const [name, value] of Object.entries(entries)) box.append(plain(name, pythonValue(value)))
    box.append(plain('Expected', displayValue(row.expected, !!row.inputs && !row.inputs.payload)))
  }
  return box
}

function hasWork(item: Item, answer: Answer) {
  return !!(item.discussion
    ? answer.plan.trim()
    : answer.code.trim() && answer.code.trim() !== item.starter.trim())
}

function contrast(label: string, value: string) {
  const row = el('div', 'examPair')
  row.append(el('small', '', label), el('strong', '', value || 'Unanswered'))
  return row
}

function requirements(parent: HTMLElement, item: Item) {
  for (const part of item.description.split('\n\n')) parent.append(el('p', 'examText', part))
  if (item.constraints.length) {
    const rules = el('ul')
    for (const c of item.constraints) rules.append(el('li', '', c))
    parent.append(el('h3', '', 'Constraints'), rules)
  }
}

function details(item: Item, mode: string, practice: (id: string) => void) {
  const { answer: a, result } = item
  const area = el('div', 'examDetail')
  const task = el('details')
  task.append(el('summary', '', 'Review the question'))
  requirements(task, item)
  area.append(task)
  if (item.discussion) {
    area.append(el('h3', '', 'Interview response'), el('p', 'examText', a.plan || 'No response recorded.'))
    if (item.outcome === 'interview') {
      area.append(
        el('h3', '', 'Self-review'),
        el(
          'p',
          'muted',
          'Check your explanation against these criteria. This discussion has no Python score.',
        ),
      )
      for (const step of steps) area.append(contrast(step.criterion, step.check))
    }
  } else {
    if (a.plan) area.append(el('h3', '', 'Your plan'), el('p', 'examText', a.plan))
    area.append(el('h3', '', 'Your draft'), preview(a.code))
    if (result) {
      const passed = result.results.filter((r) => r.passed).length
      area.append(el('h3', '', passed + ' / ' + result.results.length + ' Python checks passed'))
      const failure = result.results.find((r) => !r.passed)
      if (failure) {
        // The public example prefix has neutral IDs in an exam. Do not expose
        // later cases, even when their result is present in the graded snapshot.
        const example = item.examples[result.results.indexOf(failure)]
        if (example) {
          area.append(exampleFields(example))
          if (failure.error) area.append(plain('Python', failure.error))
          else
            area.append(
              plain(
                'Your output',
                typeof failure.inputs?.call === 'string'
                  ? String(failure.value)
                  : displayValue(failure.value, failure.kind === 'tuple'),
              ),
            )
        } else
          area.append(
            el(
              'p',
              'muted',
              'A check outside the public examples failed. Review the requirements and boundary cases.',
            ),
          )
      }
    }
    if (a.time || a.space || a.explanation) {
      const costs = el('div', 'examCosts')
      costs.append(contrast('Time', a.time), contrast('Extra space', a.space))
      area.append(costs, contrast('Your explanation', a.explanation))
    }
  }
  for (const msg of item.feedback || []) area.append(el('p', 'examTip', msg))
  if (mode === 'challenge' && item.followups?.length) {
    const extra = el('details')
    extra.append(el('summary', '', 'Try a follow-up'))
    for (const prompt of item.followups) extra.append(el('p', '', prompt))
    area.append(extra)
  }
  const id = item.problemId
  if (id)
    area.append(
      button(
        item.discussion ? 'Open rehearsal' : 'Open in practice',
        () => practice(id),
        'outline',
        'right',
      ),
    )
  return area
}

// A separate CodeMirror instance, a separate save channel and no access to ordinary
// drafts or chat. The host owns the manifest, deadlines, lock and verdicts.
export async function mountExam(initial: Exam, leave: (problemId?: string) => void) {
  let exam = initial
  let answer: Answer
  let writing: ReturnType<typeof editor> | undefined
  let activeDraft = -1
  let busy = false
  let saveTimer = 0
  let inFlight: Promise<void> | undefined
  let ticks = 0
  let review = false
  let expired = false
  let finalMode = false
  const life = new AbortController()
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('practice.retry.v1') : null
  // A completed report contains feedback. Never leave it visible behind a
  // newly protected session in another tab.
  if (channel)
    channel.onmessage = (event) => {
      if ((event.data === 'exam' || event.data === 'retry') && finalMode) {
        frame.inert = true
        frame.hidden = true
        location.reload()
      }
    }
  window.addEventListener(
    'pageshow',
    (e) => {
      if (e.persisted && finalMode) location.reload()
    },
    { signal: life.signal },
  )
  const root = el('section')
  root.id = 'exam'
  document.body.classList.add('protectedExam')
  document.body.append(root)
  const proving = exam.config.collection === proofName
  const headlineName = proving
    ? proofName
    : exam.config.collection === 'Custom'
      ? 'Custom set'
      : labels[exam.mode]
  document.title = headlineName + ' · Prometheus Practice'
  const frame = el('div', 'examFrame')
  const banner = el('div', 'examBar')
  const name = el('strong', '', headlineName)
  const state = el('span', 'examLock')
  const timer = el('span', 'examTimer')
  timer.id = 'examClock'
  const announce = el('div', 'examAlert')
  announce.role = 'alert'
  announce.hidden = true
  const save = el('span', 'examSave')
  save.id = 'examSave'
  const sheet = el('div', 'examSheet')
  const dock = el('div', 'examDock')
  frame.append(banner, sheet, dock)
  root.append(announce, frame)
  const codeHost = el('div')
  codeHost.id = 'examEditor'
  const progress = el('div', 'examQuestionList')
  progress.ariaLabel = 'Jump to question'
  progress.role = 'group'
  const title = (item: Item, index: number) =>
    (proving || exam.mode === 'surprise') && !finalMode ? 'Question ' + (index + 1) : item.title
  const timed = !!exam.deadline
  const clockLeft = () => Date.parse(exam.deadline) - Date.now()
  const active = () => exam.status === 'active' && !review
  const dirty = () =>
    active() && !!answer && JSON.stringify(answer) !== JSON.stringify(exam.items[exam.index].answer)
  const setSave = (status: string, label: string) => {
    save.dataset.state = status
    save.textContent = label
  }
  const clearError = () => {
    announce.hidden = true
    announce.replaceChildren()
  }
  function errorLine(error: unknown, again?: () => void) {
    announce.replaceChildren(
      el('span', '', error instanceof Error ? error.message : 'Could not update the exam.'),
    )
    if (again) announce.append(button('Try again', again, 'small'))
    announce.append(button('Reload saved exam', () => location.reload(), 'small'))
    announce.hidden = false
  }
  function end(id?: string) {
    clearInterval(ticks)
    clearTimeout(saveTimer)
    life.abort()
    pageLife.abort()
    channel?.close()
    writing?.view.destroy()
    leave(id)
  }
  window.addEventListener(
    'beforeunload',
    (e) => {
      if (dirty() || inFlight) {
        e.preventDefault()
        e.returnValue = true
      }
    },
    { signal: life.signal },
  )
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && active() && !busy && !expired) void autoSave()
    },
    { signal: life.signal },
  )
  // Prevent the normal workspace's Run/Submit shortcuts from reaching a hidden editor.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    { capture: true, signal: life.signal },
  )

  async function exchange(data: object) {
    const next = await examAction(exam, data)
    if (next.id !== exam.id) throw Error('This is a different exam. Reopen the saved session.')
    exam = next
    if (exam.status === 'completed' || exam.status === 'abandoned') channel?.postMessage('changed')
  }
  async function flush(next = exam.index) {
    clearTimeout(saveTimer)
    // Keystrokes can arrive during an autosave. Apply the revision from its
    // response but never overwrite the newer local answer with that response.
    const previous = answer,
      origin = exam.index
    while (inFlight) await inFlight
    if (previous !== answer || origin !== exam.index) return
    if (!active() || expired || (!dirty() && next === exam.index)) {
      if (active() && !dirty()) setSave('saved', 'Saved')
      return
    }
    const job = exchange({ action: 'save', index: exam.index, answer: { ...answer }, next })
    inFlight = job
    try {
      await job
      clearError()
      if (!dirty()) setSave('saved', 'Saved')
    } finally {
      if (inFlight === job) inFlight = undefined
    }
  }
  async function autoSave() {
    try {
      await flush()
    } catch (e) {
      setSave('failed', 'Unsaved')
      errorLine(e, () => void autoSave())
    }
  }
  function changed() {
    if (busy || expired || !active()) return
    clearTimeout(saveTimer)
    setSave('pending', 'Saving…')
    saveTimer = window.setTimeout(() => void autoSave(), 260)
  }
  async function move(go: () => Promise<void>) {
    if (busy) return
    busy = true
    frame.inert = true
    try {
      await go()
      clearError()
    } catch (e) {
      if (dirty()) setSave('failed', 'Unsaved')
      errorLine(e)
    } finally {
      frame.inert = false
      busy = false
      clock()
    }
  }
  function operate(actionName: string) {
    void move(async () => {
      await flush()
      await exchange({ action: actionName })
      if (actionName === 'abandon') return end()
      review = false
      render()
    })
  }
  function jump(index: number) {
    void move(async () => {
      if (review) {
        if (index !== exam.index)
          await exchange({
            action: 'save',
            index: exam.index,
            answer: exam.items[exam.index].answer,
            next: index,
          })
      } else await flush(index)
      review = false
      render()
    })
  }
  function checkList() {
    void move(async () => {
      await flush()
      review = true
      render()
    })
  }
  function clock() {
    if (!timed || finalMode || exam.status === 'grading') return
    const ms = clockLeft()
    const seconds = Math.max(0, Math.ceil(ms / 1000))
    timer.textContent =
      String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
    timer.classList.toggle('closing', seconds <= 60)
    if (ms <= 0 && !busy && !expired) {
      expired = true
      clearTimeout(saveTimer)
      showExpired()
    }
  }
  function top(...controls: HTMLElement[]) {
    banner.replaceChildren(name, state, el('div', 'spacer'), ...controls)
    state.textContent = finalMode ? 'Debrief' : 'Independent'
    if (timed && !finalMode && exam.status !== 'grading') {
      timer.title = 'The fixed timer continues when paused or closed.'
      timer.setAttribute('role', 'timer')
      banner.insertBefore(timer, controls[0] || null)
    }
    dock.hidden = true
    dock.replaceChildren()
    sheet.replaceChildren()
  }

  function confirmEnd() {
    const dialog = el('dialog', 'examConfirm')
    dialog.ariaLabel = 'End exam'
    const back = button('Keep working', () => dialog.close(), 'outline')
    dialog.append(
      el('h2', '', 'End this exam?'),
      el(
        'p',
        '',
        'Your saved answers will stay in exam history. You can return to coaching, but this attempt will be closed without a final grade.',
      ),
      back,
      action(
        'examEnd',
        'End exam',
        () => {
          dialog.close()
          operate('abandon')
        },
        'primary',
      ),
    )
    dialog.onclose = () => dialog.remove()
    root.append(dialog)
    dialog.showModal()
    back.focus()
  }
  const close = () => action('examQuit', 'End exam', confirmEnd, 'small', 'x')
  function showExpired() {
    pageLife.abort()
    const unsaved = dirty()
    const lost = unsaved ? JSON.stringify(answer, null, 2) : ''
    top()
    const panel = el('div', 'examCard')
    panel.append(
      el('h1', '', 'Time is up'),
      el('p', '', 'Editing has ended. Submit the saved answers when you’re ready.'),
    )
    if (unsaved) {
      // A timer expiration never promotes late local edits to saved submissions.
      const copy = el('details')
      copy.append(el('summary', '', 'Unsaved edits · copy for later'), plain('Local draft', lost))
      panel.append(copy)
    }
    panel.append(
      action('examSubmit', 'Submit saved work', () => operate('submit'), 'primary', 'send'),
      close(),
    )
    sheet.append(panel)
  }
  function pause() {
    top()
    const panel = el('div', 'examCard')
    panel.append(
      el('small', 'examKicker', 'Paused'),
      el('h1', '', 'Question ' + (exam.index + 1) + ' of ' + exam.items.length),
      el(
        'p',
        '',
        'Your place and saved answers are here. Tutoring stays locked until the exam ends.' +
          (timed ? ' Your timer is still running.' : ''),
      ),
      action('examResume', 'Resume exam', () => operate('resume'), 'primary', 'play'),
      close(),
    )
    sheet.append(panel)
  }
  function grid() {
    progress.replaceChildren()
    exam.items.forEach((item, index) => {
      const a = index === exam.index ? answer : item.answer
      const b = button(String(index + 1), () => jump(index), 'examDot')
      b.dataset.index = String(index)
      if (index === exam.index) b.setAttribute('aria-current', 'step')
      b.classList.toggle('marked', a.flagged)
      const answered = !!hasWork(item, a) && !a.skipped
      b.classList.toggle('answered', answered)
      b.ariaLabel =
        'Question ' +
        (index + 1) +
        (a.flagged ? ', flagged' : '') +
        (a.skipped ? ', skipped' : answered ? ', answered' : ', open')
      progress.append(b)
    })
    const step = progress.querySelector<HTMLElement>('[aria-current=step]')
    if (step && progress.isConnected) {
      const rect = step.getBoundingClientRect(),
        host = progress.getBoundingClientRect()
      if (rect.x < host.x || rect.right > host.right)
        progress.scrollLeft += rect.x - host.x - (host.width - rect.width) / 2
    }
  }
  function prompt(item: Item) {
    const aside = el('section', 'examPrompt')
    aside.tabIndex = 0
    const kind = item.discussion
      ? 'Signal interview'
      : proving || exam.mode === 'surprise'
        ? 'Unseen'
        : 'Question'
    aside.append(
      el('small', 'examKicker', kind + ' · ' + (exam.index + 1) + ' of ' + exam.items.length),
      el('h1', '', title(item, exam.index)),
    )
    requirements(aside, item)
    if (item.discussion) {
      aside.append(
        el(
          'p',
          'muted',
          'This is an interview rehearsal. Explain your choices in plain English. No Python verdict will be issued.',
        ),
      )
    }
    item.examples.forEach((row, i) => {
      const box = el('details')
      box.open = i === 0
      box.append(el('summary', '', 'Example ' + (i + 1)), exampleFields(row))
      aside.append(box)
    })
    return aside
  }

  function question() {
    const item = exam.items[exam.index]
    answer = { ...item.answer }
    setSave('saved', 'Saved')
    top(
      save,
      action('examPause', 'Pause', () => operate('pause'), 'small', 'clock'),
      close(),
    )
    dock.hidden = false
    const workspace = el('div', 'examWork')
    const aside = prompt(item)
    const panel = el('section', 'examAnswer')
    const tabs = el('div', 'examTabs')
    const area = el('div', 'examPanels')
    const pad = el('div', 'examNotes')
    const complexity = el('div', 'examNotes')
    const flag = action(
      'examFlag',
      '',
      () => {
        answer.flagged = !answer.flagged
        pressed(flag, answer.flagged)
        grid()
        changed()
      },
      'small',
      'flag',
    )
    flag.ariaLabel = flag.title = 'Flag for exam review'
    pressed(flag, answer.flagged)
    const allowCosts = exam.config.complexity && !item.discussion
    const last = exam.index === exam.items.length - 1
    const proceed = () => (last ? checkList() : jump(exam.index + 1))
    const askCost = () => current === 'code' && allowCosts && hasWork(item, answer) && !answer.skipped
    const next = action(
      'examNext',
      '',
      () => {
        if (current === 'read') return switchTo(firstTab())
        if (current === 'plan' && !item.discussion) return switchTo('code')
        if (askCost()) return switchTo('cost')
        proceed()
      },
      'primary',
    )
    const skip = action(
      'examSkip',
      '',
      () => {
        answer.skipped = !answer.skipped
        changed()
        update()
        if (answer.skipped) proceed()
      },
      'small',
    )
    let previousMarker = ''
    const update = () => {
      const marker = answer.skipped ? 'skipped' : hasWork(item, answer) ? 'answered' : 'blank'
      if (marker !== previousMarker) {
        previousMarker = marker
        grid()
      }
      skip.textContent = answer.skipped ? 'Include' : current === 'cost' ? 'Skip question' : 'Skip'
      skip.title = answer.skipped
        ? 'Include this answer in the final check'
        : 'Save this draft but skip its final check'
      next.textContent =
        current === 'read'
          ? 'Answer'
          : current === 'plan' && !item.discussion
            ? 'Write code'
            : askCost()
              ? 'Time & space'
              : last
                ? 'Review exam'
                : 'Next'
      overview.hidden = last && current !== 'read' && (current !== 'plan' || item.discussion) && !askCost()
    }
    function field(
      key: 'plan' | 'time' | 'space' | 'explanation',
      label: string,
      placeholder: string,
      limit: number,
    ) {
      const wrap = el('label', 'examInput')
      const input = key === 'time' || key === 'space' ? el('input') : el('textarea')
      input.id = 'exam' + key[0].toUpperCase() + key.slice(1)
      input.placeholder = placeholder
      input.value = answer[key]
      input.maxLength = limit
      input.spellcheck = false
      input.oninput = () => {
        answer[key] = input.value
        if (item.discussion && key === 'plan') {
          answer.skipped = false
          update()
        }
        changed()
      }
      if (input instanceof HTMLInputElement && exam.mode !== 'company') {
        const choices = el('datalist')
        choices.id = input.id + 'Choices'
        for (const value of [
          'O(1)',
          'O(log n)',
          'O(n)',
          'O(n log n)',
          'O(n²)',
          'O(2^n)',
          'O(n!)',
          'Unsure',
        ]) {
          choices.append(new Option(value, value))
        }
        input.setAttribute('list', choices.id)
        wrap.append(choices)
      }
      wrap.append(el('strong', '', label), input)
      return wrap
    }
    pad.append(
      field(
        'plan',
        item.discussion
          ? 'Your interview answer'
          : exam.mode === 'company'
            ? 'Clarifications and plan'
            : 'What is your plan?',
        item.discussion
          ? 'What would you clarify? Explain your policy, give an example and defend a trade-off.'
          : 'What should the caller get back? Describe how you’ll produce that result.',
        2000,
      ),
    )
    if (item.discussion) {
      pad.append(
        el('small', 'muted', 'Use this box for the whole response. You can revisit it before submitting.'),
      )
    } else {
      pad.append(button('Write Python', () => switchTo('code'), 'outline', 'right'))
    }
    function costFields(revised = false) {
      const pair = el('div', 'examCosts')
      pair.append(
        field('time', 'Time complexity', 'O(…) or unsure', 120),
        field('space', 'Extra space', 'O(…) or unsure', 120),
      )
      complexity.replaceChildren(
        el('h2', '', 'Explain this implementation'),
        el(
          'p',
          'muted',
          revised
            ? 'Your code changed. Give a fresh estimate for this revision.'
            : 'Estimate the cost of your actual solution. You can leave fields blank or write “unsure”.',
        ),
        pair,
        field(
          'explanation',
          'Why?',
          'Define your symbols. Which operation dominates? What is live at the same time?',
          1200,
        ),
      )
      if (exam.mode === 'company')
        complexity.append(el('small', 'muted', 'Include one trade-off you would defend to an interviewer.'))
      complexity.append(
        el(
          'small',
          'muted',
          'To include this answer without an estimate, leave these fields blank and continue.',
        ),
      )
    }
    if (allowCosts) costFields()
    type Tab = 'code' | 'plan' | 'cost' | 'read'
    const mobile = matchMedia('(max-width: 735px)')
    const readTab = action('examRead', 'Problem', () => switchTo('read'), 'small')
    const writeTab = action('examWrite', 'Python', () => switchTo('code'), 'small')
    const planTab = action(
      'examPlanTab',
      item.discussion ? 'Answer' : 'Plan',
      () => switchTo('plan'),
      'small',
    )
    const costTab = action('examCostsTab', 'Cost', () => switchTo('cost'), 'small')
    const buttons = { code: writeTab, plan: planTab, cost: costTab, read: readTab }
    let current: Tab = 'code'
    function switchTo(tab: Tab) {
      if (tab === 'read' && !mobile.matches) return
      current = tab
      for (const [key, b] of Object.entries(buttons)) pressed(b, key === tab)
      workspace.classList.toggle('examReading', tab === 'read')
      codeHost.hidden = tab !== 'code'
      pad.hidden = tab !== 'plan'
      complexity.hidden = tab !== 'cost'
      update()
      requestAnimationFrame(() => {
        if (tab !== current || !workspace.isConnected) return
        if (tab === 'code') {
          writing?.view.requestMeasure()
          writing?.view.focus()
        } else if (tab === 'read') aside.focus({ preventScroll: true })
        else if (!mobile.matches)
          (tab === 'plan' ? pad : complexity)
            .querySelector<HTMLElement>('input,textarea')
            ?.focus({ preventScroll: true })
      })
    }
    tabs.append(readTab)
    if (!item.discussion) tabs.append(writeTab)
    tabs.append(planTab)
    if (allowCosts) tabs.append(costTab)
    tabs.append(el('div', 'spacer'), flag)
    area.append(pad)
    if (!item.discussion) {
      area.append(codeHost)
      if (allowCosts) area.append(complexity)
    }
    panel.append(tabs, area)
    workspace.append(aside, panel)
    sheet.append(workspace)
    const back = action('examBack', 'Previous', () => jump(exam.index - 1), 'small', 'left')
    back.disabled = exam.index === 0
    const overview = action('examReview', 'Review', checkList, 'small', 'tests')
    dock.append(back, progress, skip, overview, next)
    const updateEditor = (changedCode: boolean) => {
      if (!writing || busy || activeDraft !== exam.index || !active() || expired) return
      Object.assign(answer, writing.snapshot())
      if (changedCode) {
        answer.skipped = false
        if (answer.time || answer.space || answer.explanation) {
          answer.time = answer.space = answer.explanation = ''
          if (allowCosts) costFields(true)
        }
        update()
      }
      changed()
    }
    if (!item.discussion) {
      const draft: Draft = {
        id: exam.id + '-' + exam.index,
        revision: exam.revision,
        hash: '',
        savedAt: '',
        code: answer.code,
        anchor: answer.anchor,
        head: answer.head,
      }
      if (!writing) {
        writing = editor(codeHost, draft, (doc) => onInput(doc), true)
      } else if (activeDraft !== exam.index) writing.switchDraft(draft)
      onInput = updateEditor
      activeDraft = exam.index
    }
    const firstTab = () =>
      item.discussion ||
      ((proving || exam.mode === 'surprise' || exam.mode === 'company') &&
        !answer.plan.trim() &&
        !hasWork(item, answer))
        ? 'plan'
        : 'code'
    switchTo(mobile.matches ? 'read' : firstTab())
    const reflow = () => {
      if (!mobile.matches && current === 'read') switchTo(firstTab())
    }
    mobile.addEventListener('change', reflow, { signal: pageLife.signal })
  }
  let onInput: (doc: boolean) => void = () => {}
  let pageLife = new AbortController()

  function summary() {
    const viewing = finalMode
    const abandoned = exam.status === 'abandoned'
    const back = action(
      'examReturn',
      viewing ? 'Return to practice' : 'Keep working',
      () => (viewing ? end() : jump(exam.index)),
      'small',
      'left',
    )
    if (viewing) top(back)
    else top(back, close())
    const scroll = el('div', 'examScroll')
    const list = el('section', 'examList')
    const headline = el(
      'h1',
      '',
      !viewing ? 'Review your answers' : abandoned ? 'Exam ended' : 'Your results',
    )
    headline.tabIndex = -1
    const answered = exam.items.filter((i) => !i.answer.skipped && hasWork(i, i.answer)).length
    const marked = exam.items.filter((i) => i.answer.flagged).length
    list.append(headline)
    if (viewing && !abandoned) {
      const totals = el('div', 'examTotals')
      for (const [name, label] of Object.entries(outcomes)) {
        const count = exam.items.filter((i) => i.outcome === name).length
        if (count || name === 'passed' || name === 'failed')
          totals.append(el('span', 'examState ' + name, count + ' ' + label.toLowerCase()))
      }
      list.append(
        totals,
        el(
          'p',
          'muted',
          'Open a result to review your answer. Python checks and complexity feedback are separate.',
        ),
      )
    } else if (abandoned)
      list.append(el('p', 'muted', 'Saved work only. This attempt ended before grading.'))
    else
      list.append(
        el(
          'p',
          'muted',
          answered +
            ' of ' +
            exam.items.length +
            ' answered · ' +
            marked +
            ' flagged. Submit once to check all answers. Skipped or unchanged starters receive no grade.',
        ),
      )
    exam.items.forEach((item, index) => {
      const a = item.answer
      const entered = hasWork(item, a)
      const status = abandoned
        ? ''
        : viewing
          ? item.outcome
          : a.skipped
            ? 'skipped'
            : entered
              ? 'ready'
              : ''
      const statusText = outcomes[status] || (entered ? 'Answered' : 'Blank')
      const row = el('div', 'examReviewRow')
      row.append(el('span', 'examOrdinal', String(index + 1)))
      const label = el('div', 'examReviewTitle')
      label.append(el('strong', '', title(item, index)))
      if (a.flagged) label.prepend(icon('flag'))
      if (exam.config.complexity && !item.discussion && entered) {
        label.append(
          el(
            'small',
            '',
            [
              'Time ' + (a.time || '—'),
              'Extra space ' + (a.space || '—'),
              'Explanation ' + (a.explanation.trim() ? 'given' : '—'),
            ].join('  ·  '),
          ),
        )
      }
      row.append(label, el('span', 'examState ' + status, statusText), icon(viewing ? 'down' : 'right'))
      if (viewing) {
        const card = el('details', 'examResult')
        card.dataset.outcome = item.outcome
        const summary = el('summary')
        summary.append(row)
        card.append(summary)
        card.ontoggle = () => {
          if (card.open && card.childElementCount === 1) card.append(details(item, exam.mode, end))
        }
        list.append(card)
      } else {
        const link = button('', () => jump(index), 'examReviewEntry')
        link.append(row)
        list.append(link)
      }
    })
    if (!viewing) {
      dock.hidden = false
      dock.append(
        el('small', 'muted', 'Submission locks all drafts.'),
        el('div', 'spacer'),
        action('examSubmit', 'Submit exam', () => operate('submit'), 'primary', 'send'),
      )
    }
    scroll.append(list)
    sheet.append(scroll)
    requestAnimationFrame(() => headline.focus({ preventScroll: true }))
  }
  async function grade() {
    top()
    const panel = el('div', 'examCard')
    const heading = el('h1', '', 'Checking answers')
    const detail = el('p', 'muted')
    detail.role = 'status'
    const meter = el('progress')
    meter.max = exam.items.length
    meter.ariaLabel = 'Exam progress'
    const controller = new AbortController()
    const halt = action(
      'examCancel',
      'Pause checks',
      () => {
        controller.abort()
        halt.disabled = true
        detail.textContent = 'Pausing…'
      },
      'outline',
      'stop',
    )
    panel.append(heading, meter, detail, halt)
    sheet.append(panel)
    try {
      while (exam.status === 'grading' && exam.work && !controller.signal.aborted) {
        const { index, code, receipt } = exam.work
        heading.textContent = 'Checking question ' + (index + 1) + ' of ' + exam.items.length
        meter.value = index
        let outputs
        try {
          outputs = await runPython(
            code,
            receipt.cases,
            controller.signal,
            (msg) => {
              detail.textContent = msg
            },
            receipt.runner,
          )
        } catch (e) {
          if (controller.signal.aborted) break
          // A runtime outage is retained separately from a failed learner check.
          await exchange({ action: 'error', index, runId: receipt.id })
          continue
        }
        await exchange({ action: 'finish', index, runId: receipt.id, outputs })
      }
      if (exam.status !== 'grading') return render()
      if (exam.work) {
        panel.replaceChildren(
          el('h1', '', 'Checks paused'),
          el('p', '', 'Your submitted drafts are locked. Resume checking here or reopen Practice later.'),
          action('examContinue', 'Resume checks', () => void grade(), 'primary', 'play'),
        )
        return
      }
      const retryable = exam.items.some((i) => i.outcome === 'unchecked' && (i.attempts ?? 0) < 3)
      panel.replaceChildren(
        el('h1', '', 'Some answers could not be checked'),
        el(
          'p',
          '',
          'A check timed out or the Python runtime was unavailable. Unchecked answers remain separate from incorrect answers.',
        ),
      )
      if (retryable) panel.append(action('examRetry', 'Retry checks', () => operate('retry'), 'primary'))
      panel.append(
        action('examRelease', 'Finish with unchecked answers', () => operate('release'), 'outline'),
      )
    } catch (e) {
      // The server may already have accepted the previous answer. Reconnect
      // to its durable cursor before attempting another submission.
      halt.remove()
      heading.textContent = 'Review interrupted'
      detail.textContent = 'Reload the saved exam to continue from the last recorded check.'
      errorLine(e)
    }
  }

  function render() {
    pageLife.abort()
    pageLife = new AbortController()
    finalMode = exam.status === 'completed' || exam.status === 'abandoned'
    root.dataset.status = exam.status
    if (finalMode || exam.status === 'grading') {
      clearInterval(ticks)
      writing?.view.destroy()
      writing = undefined
    }
    if (finalMode) summary()
    else if (exam.status === 'grading') void grade()
    else if (exam.status === 'paused') pause()
    else if (review) summary()
    else question()
  }
  if (timed) ticks = window.setInterval(clock, 500)
  render()
  clock()
}
