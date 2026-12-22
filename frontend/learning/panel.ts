import './panel.css'
import { codeBox, dateLabel } from '../components/lesson'
import { ApiError, formatName, type Problem, request, type Snapshot } from '../components/practice'
import { button, el, icon, modal } from '../components/ui'

interface Hooks {
  archive: () => void
  flush: () => Promise<void>
  startRetry: (id: string) => void
  visit: (id: string) => void
  assisted: () => void
  ask: (message: string) => void
}
interface Suggestion {
  id: string
  problemId: string
  title: string
  reason: string
  prompt: string
  action: 'retry' | 'practice' | 'complexity'
  evidence: string[]
}
interface PracticeCopy {
  id: string
  name: string
  revision: number
  assisted: boolean
  passed: boolean
  createdAt: string
}
type Saved = PracticeCopy | { id: string; name: string; createdAt: string; origin: 'junli' }
interface Reflection {
  attemptId: string
  revision: number
  time: string
  space: string
  explanation: string
  createdAt: string
}
interface Learning {
  next: Suggestion | null
  saved: Saved[]
  reflections: Reflection[]
  question: string
  stats: { attempts: number; assisted: number; independent: number; retries: number }
}
const labels = { next: 'Next step', complexity: 'Complexity', saved: 'Saved solutions' }
type Tab = keyof typeof labels
const tabs = Object.keys(labels) as Tab[]
const id = (suffix: string) => 'learn' + suffix[0].toUpperCase() + suffix.slice(1)

function action(key: string, label: string, click: () => void, style = 'small', glyph?: string) {
  const item = button(label, click, style, glyph)
  item.id = id(key)
  return item
}

function reflectionList(entries: Reflection[]) {
  const history = el('div', 'learn-log')
  history.id = 'learnHistory'
  if (!entries.length) return history
  history.append(el('h3', '', 'Your previous answers'))
  for (const entry of entries) {
    const group = el('details')
    const date = el('summary', '', dateLabel(entry.createdAt) + ' · Revision ' + entry.revision)
    date.prepend(icon('clock'))
    group.append(date)
    for (const [label, text] of [
      ['Time', entry.time],
      ['Auxiliary space', entry.space],
      ['Why', entry.explanation],
    ]) {
      if (!text) continue
      const line = el('p', 'learn-answer')
      line.append(el('strong', '', label + '  '), text)
      group.append(line)
    }
    history.append(group)
  }
  return history
}

// Keep the selected submission pinned while the editor finishes autosaving.
// The server reads the submitted code and help status from the original run.
export function saveSubmission(
  problem: Problem,
  record: Snapshot,
  earlier: boolean,
  flush: Hooks['flush'],
  current: () => boolean,
  saved: (name: string) => void,
) {
  const form = el('form')
  form.id = 'saveSubmission'
  const task = el('div', 'learn-task')
  task.append(el('span', 'chip', formatName(problem)), el('strong', '', problem.title))
  const details = el('p', 'muted')
  details.append(
    el('strong', 'passed', record.results.length + ' / ' + record.results.length + ' passed'),
    ' · Revision ' + record.revision + ' · ' + dateLabel(record.createdAt),
  )
  form.append(task, details)
  if (earlier) form.append(el('p', 'muted', 'This saves the earlier passing code. Your current draft stays in the editor.'))
  const field = el('label', 'learn-field', 'Solution name')
  const name = el('input')
  name.id = field.htmlFor = 'solutionName'
  name.maxLength = 60
  name.required = true
  name.autocomplete = 'off'
  name.value = 'My solution · Revision ' + record.revision
  name.placeholder = 'e.g. One-pass hash map'
  field.append(name)
  const error = el('div', 'failed')
  error.role = 'alert'
  error.hidden = true
  const controls = el('div', 'row')
  const cancel = button('Cancel', () => dialog.close())
  cancel.type = 'button'
  const save = el('button', 'primary', 'Save solution')
  save.type = 'submit'
  controls.append(cancel, save)
  form.append(field, error, controls)
  const dialog = modal('Save solution', form)
  const live = () => form.isConnected && dialog.open && current()
  name.focus()
  name.select()
  name.oninput = () => {
    save.disabled = !name.value.trim()
    error.hidden = true
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const title = name.value.trim()
    if (!title || save.disabled || !live()) return
    name.readOnly = save.disabled = cancel.disabled = true
    save.textContent = 'Saving…'
    try {
      await flush()
      if (!live()) return
      const copy = await request<PracticeCopy>('/problems/' + encodeURIComponent(problem.id) + '/save-solution', {
        attemptId: problem.attemptId,
        revision: problem.draft.revision,
        submissionId: record.id,
        name: title,
      })
      if (!copy.passed || copy.revision !== record.revision)
        throw Error('Check Saved solutions to verify this copy.')
      if (live()) dialog.close()
      if (current()) saved(copy.name)
    } catch (e) {
      if (!live()) return
      error.textContent = e instanceof Error ? e.message : 'Could not save this solution.'
      error.hidden = false
      name.focus()
    } finally {
      name.readOnly = save.disabled = cancel.disabled = false
      save.textContent = 'Save solution'
    }
  }
}

export function openLearning(problem: Problem, hooks: Hooks, tab: Tab = 'next'): void {
  const prefix = '/problems/' + encodeURIComponent(problem.id)
  const root = el('div')
  root.id = 'learning'
  const bar = el('div', 'learn-tabs')
  bar.role = 'tablist'
  bar.ariaLabel = 'Practice review'
  const status = el('div')
  status.id = 'learnStatus'
  status.role = 'status'
  const panel = { next: el('section'), complexity: el('section'), saved: el('section') }
  const buttons = tabs.map((key, index) => {
    const item = action(key, labels[key], () => activate(key), '')
    item.role = 'tab'
    panel[key].id = item.id + 'Panel'
    panel[key].role = 'tabpanel'
    item.setAttribute('aria-controls', panel[key].id)
    panel[key].setAttribute('aria-labelledby', item.id)
    item.onkeydown = (e) => {
      const n = {
        ArrowLeft: index + tabs.length - 1,
        ArrowRight: index + 1,
        Home: 0,
        End: tabs.length - 1,
      }[e.key]
      if (n === undefined) return
      e.preventDefault()
      activate(tabs[n % tabs.length])
    }
    return item
  })
  bar.append(...buttons)
  const task = el('div', 'learn-task')
  task.append(el('span', 'chip', formatName(problem)), el('strong', '', problem.title))
  root.append(bar, status, task, ...Object.values(panel))
  const dialog = modal('Practice review', root)
  const live = () => root.isConnected && dialog.open
  function activate(key: Tab) {
    tabs.forEach((value, i) => {
      buttons[i].ariaSelected = String(key === value)
      buttons[i].tabIndex = key === value ? 0 : -1
      panel[value].hidden = key !== value
    })
    buttons[tabs.indexOf(key)].focus({ preventScroll: true })
    dialog.scrollTop = 0
  }
  function inform(text: string, failed = false) {
    status.classList.toggle('failed', failed)
    status.textContent = text
    if (failed && live()) status.scrollIntoView({ block: 'nearest' })
  }
  let busy = false
  async function run(message: string, fn: () => Promise<void>) {
    if (busy || !live()) return
    busy = true
    root.setAttribute('aria-busy', 'true')
    inform(message)
    try {
      await hooks.flush()
      if (live()) await fn()
    } catch (e) {
      const reason =
        e instanceof ApiError && e.status === 409
          ? e.message + ' Copy any unsaved answers before reopening Review.'
          : e instanceof Error
            ? e.message
            : 'Could not complete this request. Try again.'
      inform(reason, true)
    } finally {
      busy = false
      root.removeAttribute('aria-busy')
    }
  }
  function write<T>(path: string, data: object) {
    return request<T>(prefix + '/' + path, {
      ...data,
      attemptId: problem.attemptId,
      revision: problem.draft.revision,
    })
  }
  function leave(fn: () => void) {
    if (busy) return
    dialog.close()
    fn()
  }
  // Retain unfinished answers through tab changes, closing Review, and composing a tutor question.
  // Scope them to the current attempt only. Saved records come from the local practice API.
  function field(key: string, label: string, placeholder: string, max: number, noteKey = key) {
    const storageKey = 'practice.review.' + problem.attemptId + '.' + noteKey
    const wrapper = el('label', 'learn-field', label)
    const input = max > 120 ? el('textarea') : el('input')
    input.id = wrapper.htmlFor = id(key)
    input.placeholder = placeholder
    input.maxLength = max
    if (input instanceof HTMLTextAreaElement) input.rows = max > 300 ? 3 : 2
    try {
      input.value = sessionStorage.getItem(storageKey) ?? ''
    } catch {}
    function persist() {
      try {
        if (input.value) sessionStorage.setItem(storageKey, input.value)
        else sessionStorage.removeItem(storageKey)
      } catch {
        inform(
          'This browser cannot retain unsaved fields. Save or copy your entries before closing Review.',
          true,
        )
      }
    }
    input.oninput = persist
    wrapper.append(input)
    return {
      wrapper,
      input,
      read: () => input.value.trim(),
      clear: (saved: string, retain = false) => {
        if (input.value.trim() === saved) {
          if (!retain) input.value = ''
          try {
            sessionStorage.removeItem(storageKey)
          } catch {
            /* session storage may be unavailable */
          }
        }
      },
    }
  }
  const time = field('time', 'Time complexity', 'O(…)', 120)
  const space = field('space', 'Auxiliary space', 'O(…)', 120)
  const why = field(
    'explanation',
    'Why?',
    'Define n. Which operations and extra data structures drive your costs?',
    1200,
  )
  const name = field('name', 'Solution name', 'Give this approach a name', 60)
  let data: Learning

  function drawNext() {
    const target = panel.next
    target.replaceChildren()
    const stats = el('dl', 'learn-stats')
    const entries = [
      ['Attempts submitted', data.stats.attempts],
      ['Independent passes', data.stats.independent],
      ['Assisted passes', data.stats.assisted],
      ['Retries submitted', data.stats.retries],
    ] as const
    for (const [label, count] of entries) {
      const stat = el('div')
      stat.append(el('dt', '', label), el('dd', '', String(count)))
      stats.append(stat)
    }
    stats.title = 'For this version only. Repeated code cannot add more passes.'
    const next = data.next
    const retryHere = next?.action === 'retry' && next.problemId === problem.id
    const retry = action(
      'retry',
      'Start independent retry',
      () => leave(() => hooks.startRetry(problem.id)),
      retryHere ? 'primary' : 'outline',
      'reset',
    )
    const warning = el(
      'small',
      'learn-warning',
      'A retry saves your draft in History and starts fresh. Coaching and solutions stay locked during the retry.',
    )
    const card = el('section', 'learn-suggestion')
    card.id = 'learnRecommendation'
    target.append(stats, card)
    if (next) {
      const here = next.problemId === problem.id
      const lines = el('ul')
      for (const text of next.evidence) lines.append(el('li', '', text))
      const evidence = el('details', 'learn-why')
      const summary = el('summary', '', 'Why this step?')
      summary.id = 'learnWhy'
      evidence.append(summary, next.evidence.length ? lines : el('p', 'muted', next.reason))
      const launch = el('div', 'learn-launch')
      if (retryHere) {
        const text = el('span', '', 'Start independent retry')
        text.id = 'learnAction'
        retry.replaceChildren(icon('reset'), text)
        launch.append(retry, warning)
      } else if (next.action === 'retry') {
        launch.append(
          action(
            'action',
            'Retry independently',
            () => leave(() => hooks.startRetry(next.problemId)),
            'primary',
            'reset',
          ),
          el(
            'small',
            'learn-warning',
            'The target draft goes to History. Coaching and solutions stay locked during the retry.',
          ),
        )
      } else if (here && next.action === 'complexity') {
        launch.append(
          action('action', 'Explain complexity', () => activate('complexity'), 'primary', 'clock'),
        )
      } else {
        launch.append(
          action(
            'action',
            here ? 'Continue practice' : 'Visit problem',
            () => leave(() => hooks.visit(next.problemId)),
            'primary',
            'right',
          ),
        )
        if (next.action === 'complexity')
          launch.append(el('small', 'learn-warning', 'Then open Review → Complexity for that problem.'))
      }
      const tools = el('div', 'row learn-tools')
      const edit = el('div', 'learn-edit')
      edit.hidden = true
      const note = field(
        'note',
        'What should change?',
        'Tell us what this suggestion missed.',
        300,
        'note.' + next.id,
      )
      const decide = (kind: 'dismiss' | 'correct') =>
        run('Updating your review…', async () => {
          const value = kind === 'dismiss' ? '' : note.read()
          note.input.readOnly = true
          const response = await write<{ ok: boolean }>('review', {
            id: next.id,
            action: kind,
            note: value,
          }).finally(() => (note.input.readOnly = false))
          if (!response.ok) throw Error('The review was not updated.')
          note.clear(note.read())
          const result = kind === 'dismiss' ? 'Suggestion dismissed.' : 'Correction saved.'
          await refreshNext(result)
        })
      const correct = action('correct', 'Correct this', () => {
        edit.hidden = !edit.hidden
        correct.ariaExpanded = String(!edit.hidden)
        if (!edit.hidden) note.input.focus()
      })
      edit.id = 'learnEdit'
      correct.setAttribute('aria-controls', edit.id)
      correct.ariaExpanded = 'false'
      edit.append(
        note.wrapper,
        el(
          'small',
          'learn-caption',
          'Your correction retires this suggestion and keeps your test results intact.',
        ),
        action('update', 'Save correction', () => decide('correct'), 'outline', 'check'),
      )
      tools.append(
        correct,
        action('dismiss', 'Dismiss', () => decide('dismiss')),
      )
      card.append(
        el('small', 'learn-kicker', here ? 'Suggested for this problem' : 'Suggested from your library'),
        el('h3', '', next.title),
      )
      if (next.evidence.length) card.append(el('p', '', next.reason))
      if (next.prompt && next.prompt !== next.reason) card.append(el('p', 'learn-prompt', next.prompt))
      card.append(evidence)
      card.append(launch, tools, edit)
    } else {
      card.append(
        el('h3', '', 'No suggestion right now'),
        el('p', '', 'Continue practicing, explain your costs, or try this problem independently.'),
      )
    }
    if (!retryHere) {
      const actions = el('div', 'learn-retry')
      actions.append(el('h3', '', 'Retry this problem'), warning, retry)
      target.append(actions)
    }
  }

  async function refreshNext(success: string) {
    inform(success)
    try {
      const fresh = await request<Learning>(prefix + '/learning')
      data.next = fresh.next
      data.stats = fresh.stats
      const hadFocus = panel.next.contains(document.activeElement)
      drawNext()
      if (hadFocus && live()) activate('next')
    } catch {
      panel.next.replaceChildren(
        el('p', '', 'Could not refresh your recommendation.'),
        action('reload', 'Refresh', load, 'outline', 'reset'),
      )
      inform(success + ' Reopen Review to refresh suggestions.', true)
    }
  }

  function drawComplexity() {
    const prior = data.reflections.find(
      (row) => row.attemptId === problem.attemptId && row.revision === problem.draft.revision,
    )
    if (prior && !time.read() && !space.read() && !why.read()) {
      time.input.value = prior.time
      space.input.value = prior.space
      why.input.value = prior.explanation
    }
    const fields = el('div', 'learn-costs')
    fields.append(time.wrapper, space.wrapper)
    const controls = el('div', 'row learn-controls')
    const values = () => ({ time: time.read(), space: space.read(), explanation: why.read() })
    const save = action(
      'reflect',
      'Save answer',
      () =>
        run('Saving answer…', async () => {
          const answer = values()
          if (!answer.time && !answer.space && !answer.explanation) {
            time.input.focus()
            throw Error('Add your estimate or explain what you’re unsure about.')
          }
          const result = await write<Reflection>('reflect', answer)
          time.clear(answer.time, true)
          space.clear(answer.space, true)
          why.clear(answer.explanation, true)
          const old = panel.complexity.querySelector('#learnHistory')
          data.reflections = [
            result,
            ...data.reflections.filter(
              (r) =>
                r.createdAt !== result.createdAt ||
                r.attemptId !== result.attemptId ||
                r.revision !== result.revision,
            ),
          ]
          old?.replaceWith(reflectionList(data.reflections))
          await refreshNext('Answer saved as a self-report.')
        }),
      'primary',
      'check',
    )
    const ask = action(
      'ask',
      'Ask Prometheus',
      () => {
        const answers = values()
        const message = [
          'Review both estimates for my current draft of ' + problem.title + '.',
          'Time: ' + (answers.time || 'unsure'),
          'Auxiliary space: ' + (answers.space || 'unsure'),
          'Why: ' + (answers.explanation || 'unsure'),
          'Use two lines. Count worst-case work, then peak extra storage. Exclude the original input and output. Name any new data that actually grows with n.',
        ].join('\n')
        leave(() => hooks.ask(message))
      },
      'outline',
    )
    ask.title = 'Prepare a question in chat for you to send'
    controls.append(save, ask)
    const question = el('div', 'learn-question')
    question.append(el('small', 'learn-kicker', 'Prometheus · Practice prompt'), el('p', '', data.question))
    const guide = el('details', 'learn-why')
    const checks = el('ul')
    for (const tip of [
      'Time counts operations. Try an input where an early return happens as late as possible.',
      'Auxiliary space counts extra storage alive at once. Exclude the original input and report output separately.',
      'An enumerate iterator over a list holds a counter and a reference. A fixed number of these takes O(1) extra space even across many iterations.',
      'A generator yields values on demand. Check whether the code builds a list, grows a dictionary or keeps recursive calls alive.',
    ])
      checks.append(el('li', '', tip))
    guide.append(el('summary', '', 'How to count time and space'), checks)
    panel.complexity.replaceChildren(
      question,
      guide,
      fields,
      why.wrapper,
      controls,
      el(
        'small',
        'learn-caption',
        'Save your own estimate, or prepare a question in chat. Nothing sends automatically.',
      ),
      reflectionList(data.reflections),
    )
  }

  function drawSaved() {
    const save = action(
      'save',
      'Save draft',
      () =>
        run('Saving solution…', async () => {
          const value = name.read()
          if (!value) {
            name.input.focus()
            throw Error('Give this solution a name first.')
          }
          const saved = await write<PracticeCopy>('save-solution', { name: value })
          name.clear(value)
          data.saved = [saved, ...data.saved.filter((s) => s.id !== saved.id)]
          drawSolutions()
          inform('Saved “' + saved.name + '” for this version.')
        }),
      'primary',
      'check',
    )
    name.input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.repeat) {
        e.preventDefault()
        save.click()
      }
    }
    const box = el('div', 'learn-save')
    box.append(name.wrapper, save)
    const list = el('div')
    list.id = 'learnSolutions'
    function drawSolutions() {
      list.replaceChildren()
      if (!data.saved.length) {
        list.append(el('p', 'muted', 'Your saved approaches for this version will appear here.'))
        return
      }
      for (const item of data.saved) {
        const entry = el('section', 'learn-entry')
        const meta = el('div', 'learn-meta')
        const source = el('div')
        const label =
          'origin' in item
            ? 'Jun Li' + (item.createdAt ? ' · ' + dateLabel(item.createdAt) : '')
            : dateLabel(item.createdAt) + ' · Revision ' + item.revision
        source.append(el('h3', '', item.name), el('small', '', label))
        const viewer = el('div')
        viewer.hidden = true
        const toggle = button(
          'Reveal',
          async () => {
            if (busy) return
            if (!viewer.firstChild) {
              await run('Opening saved code…', async () => {
                const result = await write<{ code: string }>('read-solution', { id: item.id })
                hooks.assisted()
                if (!live()) return
                const box = codeBox(result.code)
                const copy = box.querySelector('button')!
                copy.onclick = async () => {
                  try {
                    await navigator.clipboard.writeText(result.code)
                    copy.textContent = 'Copied'
                    inform('Python code copied.')
                  } catch {
                    inform('Clipboard unavailable. Select the code to copy it.', true)
                  }
                }
                viewer.append(box)
                inform('This attempt now counts as assisted.')
              })
            }
            if (!viewer.firstChild) return
            viewer.hidden = !viewer.hidden
            toggle.ariaExpanded = String(!viewer.hidden)
            toggle.textContent = viewer.hidden ? 'Reveal' : 'Hide'
          },
          'small',
        )
        toggle.ariaExpanded = 'false'
        toggle.dataset.reveal = item.id
        meta.append(source, toggle)
        const tags = el('div', 'learn-tags')
        if ('origin' in item) tags.append(el('span', '', 'Imported · No Practice grade transferred'))
        else
          tags.append(
            el('span', item.passed ? 'passed' : '', item.passed ? 'Passed submission' : 'No recorded pass'),
            el('span', '', item.assisted ? 'Assisted' : 'No help recorded'),
          )
        entry.append(meta, tags, viewer)
        list.append(entry)
      }
    }
    drawSolutions()
    panel.saved.replaceChildren(
      box,
      el(
        'small',
        'learn-caption',
        'Save a separate copy of your current Python draft. Revealing saved code counts as assistance and leaves your editor untouched.',
      ),
      button('Jun Li history', () => leave(hooks.archive), 'outline', 'clock'),
      list,
    )
  }
  function load() {
    run('Loading review…', async () => {
      try {
        data = await request<Learning>(prefix + '/learning')
        if (!live()) return
        drawNext()
        drawComplexity()
        drawSaved()
        inform('')
      } catch (e) {
        for (const section of Object.values(panel))
          section.replaceChildren(button('Try again', load, 'outline', 'reset'))
        throw e
      }
    })
  }
  activate(tab)
  load()
}
