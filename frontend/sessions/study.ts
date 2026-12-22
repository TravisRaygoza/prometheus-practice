import './study.css'
import { proofName, type Options } from '../components/variations'
import { button, el, get, modal, toast } from '../components/ui'
import { request } from '../components/practice'
import { modes, type Config, type Home, type Mode, type Step, type Today } from './types'
import { dateLabel } from '../components/lesson'

interface Hooks {
  flush: () => Promise<void>
  enter: () => void
  practice: (id: string) => Promise<void>
  current: () => string
  review: () => void
  ask: (prompt: string) => void
}
const copy: Record<Mode, string> = {
  today: 'A short recall, focused practice and a reflection. Times are estimates.',
  test: 'Choose a topic or collection for a random set of distinct exercises.',
  weakness:
    'Practice a specific gap, a smaller prerequisite and related problems. Your review records guide the choice.',
  company:
    'Clarify a signal-processing task and solve original backend problems. The discussion uses self-review.',
  surprise: 'Try unseen tasks with titles and topic clues hidden. Write a plan before coding.',
  challenge:
    'Choose a skill. Prometheus assembles a set from verified tasks and related requirements. Follow-ups appear in review when available.',
}
const stage: Record<string, string> = {
  recall: 'Recall',
  code: 'Solve',
  reflect: 'Reflect',
  interview: 'Interview',
}
const field = (key: string, title: string, values: Record<string, string>) => {
  const wrap = el('label', 'studyField', title)
  const input = el('select')
  input.id = 'session' + key
  for (const [value, name] of Object.entries(values)) input.add(new Option(name, value))
  wrap.append(input)
  return { wrap, input }
}
const names = (values: string[]) => Object.fromEntries(values.map((v) => [v, v]))
const durations = (values: number[]) =>
  Object.fromEntries(values.map((v) => [v, v ? v + ' min' : 'Untimed']))
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Reopen the session to continue.')
function stepRow(item: Step, index: number, active = false) {
  const row = el('div', 'studyStep' + (active ? ' current' : ''))
  row.append(el('span', 'stepNumber', String(index + 1).padStart(2, '0')))
  const desc = el('div')
  const details = el('details')
  details.append(el('summary', '', 'Why this task?'), el('p', '', item.reason))
  desc.append(
    el('small', '', stage[item.stage] + ' · ' + item.minutes + ' min'),
    el('strong', '', item.title),
    details,
  )
  if (item.outcome) desc.append(el('span', 'studyOutcome', item.outcome))
  row.append(desc)
  return row
}

export function mountStudy(initial: Home, hooks: Hooks) {
  let home = initial
  let daily = home.today
  const bar = get('todayBar'),
    today = get('today'),
    exams = get('exams')
  let working = false
  // Keep unsent text tab-local until the next deliberate step action.
  const draftKey = (plan: Today) => ['study.notes', plan.id, plan.index, plan.revision].join('.')
  function readNote(plan: Today) {
    try {
      return sessionStorage.getItem(draftKey(plan)) ?? plan.items[plan.index].notes
    } catch {
      return plan.items[plan.index].notes
    }
  }
  function drawBar() {
    bar.replaceChildren()
    const active = daily
    bar.hidden = !active
    today.classList.toggle('planned', !!active)
    today.title = 'Today'
    if (!active) return
    const index = active.index
    const step = active.items[index]
    if (active.status === 'paused') {
      bar.hidden = true
      today.title = 'Today · Paused'
      return
    }
    const label = button(
      index + 1 + ' / ' + active.items.length + '  ·  ' + stage[step.stage],
      () => void open(true),
      'dailyLabel',
      'down',
    )
    label.ariaLabel = 'Open current plan'
    const detail = el('span', 'dailyBrief', active.quiet ? step.title : step.prompt)
    detail.title = step.prompt
    const switcher = button('Open task', () => void go(step), 'small')
    const next = button('Next step', () => void advance('next'), 'small', 'right')
    next.id = 'dailyNext'
    next.textContent = active.items.filter((i) => !i.outcome).length === 1 ? 'Finish' : 'Next step'
    bar.append(label, detail, el('div', 'spacer'), switcher, next)
  }
  async function go(step: Step) {
    get<HTMLDialogElement>('dialog').close()
    try {
      await hooks.flush()
      await hooks.practice(step.problemId)
    } catch (e) {
      toast(errorText(e))
    }
  }
  async function advance(action: string, fields: object = {}, after?: () => void) {
    if (!daily || working) return
    const was = daily
    working = true
    const dialog = get<HTMLDialogElement>('dialog')
    try {
      await hooks.flush()
      const result = await request<Today>('/sessions/' + was.id + '/today', {
        action,
        revision: was.revision,
        notes: readNote(was),
        ...fields,
      })
      try {
        sessionStorage.removeItem(draftKey(was))
      } catch {}
      daily = ['active', 'paused'].includes(result.status) ? result : undefined
      drawBar()
      if (!daily) {
        showPlan(result)
        return
      }
      if (after) {
        dialog.close()
        after()
        return
      }
      if (action === 'note' || action === 'quiet') {
        showPlan(daily)
        return
      }
      dialog.close()
      if (action === 'pause') {
        toast('Paused. Open Today to resume.')
        return
      }
      await go(daily.items[daily.index])
      if (daily.items[daily.index].stage === 'reflect') showPlan(daily)
    } catch (e) {
      if (dialog.open) {
        const info = dialog.querySelector('.studyInfo')
        if (info) info.textContent = errorText(e)
      } else toast(errorText(e))
    } finally {
      working = false
    }
  }
  function showPlan(plan: Today) {
    const closed = ['completed', 'abandoned'].includes(plan.status),
      paused = plan.status === 'paused'
    const item = plan.items[plan.index]
    const box = el('div', 'studyBox')
    const d = modal(
      closed ? 'Session review' : paused ? 'Today · Paused' : 'Today · ' + plan.config.minutes + ' min',
      box,
    )
    const status = el('p', 'studyInfo')
    status.setAttribute('role', 'status')
    const notes = el('textarea')
    notes.placeholder = 'My prediction, plan or reflection…'
    notes.ariaLabel = 'Step notes'
    notes.maxLength = 2048
    notes.value = readNote(plan)
    notes.oninput = () => {
      try {
        sessionStorage.setItem(draftKey(plan), notes.value)
      } catch {
        status.textContent = 'Use Save note before closing.'
      }
    }
    function leave(next: () => void) {
      if (notes.value !== item.notes) void advance('note', { notes: notes.value }, next)
      else {
        d.close()
        next()
      }
    }
    const send = (action: string, data: object = {}) =>
      void advance(action, { notes: notes.value, ...data })
    if (!closed && !paused) {
      const current = el('section', 'studyFocus')
      current.append(
        el('small', '', stage[item.stage] + ' · ' + item.minutes + ' min'),
        el('h3', '', item.title),
        el('p', '', item.prompt),
        notes,
      )
      const buttons = el('div', 'row')
      const start = button('Open task', () => leave(() => void go(item)), 'primary', 'right')
      const save = button('Save note', () => send('note'), 'outline')
      save.id = 'dailyNote'
      const next = button(
        plan.items.filter((i) => !i.outcome).length === 1 ? 'Finish' : 'Next step',
        () => send('next'),
        'outline',
      )
      next.id = 'planNext'
      buttons.append(start, save, next)
      current.append(buttons)
      box.append(current)
      const extras = el('div', 'row')
      if (item.stage === 'code') extras.append(button('Replace task', () => send('replace'), 'small'))
      extras.append(
        button('Skip', () => send('skip'), 'small'),
        button('Pause', () => send('pause'), 'small'),
        button(plan.quiet ? 'Resume suggestions' : 'Quiet session', () => send('quiet'), 'small'),
      )
      if (hooks.current() === item.problemId) {
        extras.append(
          button(
            'Ask Prometheus',
            () => leave(() => hooks.ask(item.prompt + ' My thoughts: ' + notes.value)),
            'small',
          ),
        )
        if (item.stage === 'reflect')
          extras.append(button('Time & space', () => leave(hooks.review), 'small'))
      }
      box.append(extras)
    } else if (paused) {
      box.append(
        el('p', 'muted', 'Continue with your saved drafts and current step.'),
        button('Resume session', () => send('resume'), 'primary', 'play'),
      )
    } else
      box.append(
        el(
          'p',
          'muted',
          plan.status === 'completed'
            ? 'Session finished. Only graded submissions count as passes.'
            : 'Ended early. Your drafts and earlier work are still available.',
        ),
      )
    box.append(status)
    plan.items.forEach((i, n) => {
      const row = stepRow(i, n, !closed && n === plan.index)
      if (i.notes) row.children[1].append(el('p', 'studyNote', i.notes))
      if (!closed && !paused && !i.outcome && n !== plan.index)
        row.append(button('Go', () => send('jump', { next: n }), 'small', 'right'))
      if (closed) row.append(button('Open', () => void go(i), 'small', 'right'))
      box.append(row)
    })
    box.append(
      closed
        ? button('Back to Today', () => void open(true), 'outline')
        : button('End session early', () => send('end'), 'small'),
    )
    d.scrollTop = 0
  }
  function setup(isDaily: boolean, showProof = false) {
    const box = el('div', 'studyBox')
    const d = modal(isDaily ? 'Practice today' : 'Exams', box)
    d.scrollTop = 0
    const options = home.options!
    const mode = field('Mode', 'Exam', {
      ...Object.fromEntries(Object.entries(modes).filter(([key]) => key !== 'today')),
      custom: 'Custom set',
      prove: proofName,
    })
    const goal = field('Goal', 'Goal', {
      balanced: 'Balanced',
      algorithms: 'Algorithms',
      interview: 'Interview prep',
      review: 'Review',
    })
    const length = field(
      'Minutes',
      isDaily ? 'Session length' : 'Timer',
      durations(isDaily ? [20, 35, 60] : [0, 20, 35, 60, 90]),
    )
    const size = field('Count', 'Questions', names(Array.from({ length: 10 }, (_, i) => String(i + 1))))
    length.input.value = isDaily ? '35' : '0'
    size.input.value = '10'
    const series = field('Collection', 'Collection', {
      '': 'All collections',
      ...Object.fromEntries(
        options.collections.map((x) => [
          x,
          /^[WS]\d$/.test(x) ? (x[0] === 'W' ? 'Week ' : 'Set ') + x[1] : x,
        ]),
      ),
    })
    const topic = field('Topic', 'Topic', { '': 'All topics', ...names(options.topics) })
    const difficulty = field('Difficulty', 'Difficulty', {
      '': 'All levels',
      ...names(['Easy', 'Medium', 'Hard']),
    })
    const format = field('Format', 'Format', {
      '': 'All formats',
      'real-world': 'Coding',
    })
    const complexity = el('input')
    complexity.type = 'checkbox'
    complexity.checked = true
    const costs = el('label', 'studyCosts')
    costs.append(complexity, 'Ask for time and extra space')
    const fields = el('div', 'studyGrid')
    fields.append((isDaily ? goal : mode).wrap, length.wrap)
    if (!isDaily) fields.append(size.wrap)
    const filters = el('div', 'studyGrid')
    filters.append(series.wrap, topic.wrap, format.wrap, difficulty.wrap)
    const about = el('p', 'studyCopy')
    const note = el('p', 'studyInfo')
    note.setAttribute('role', 'status')
    const outline = el('div', 'studyOutline')
    const policy = el('p', 'studyPolicy')
    const key = 'practice.session.options.' + (isDaily ? 'today' : 'exam')
    function config(): Config {
      const proof = !isDaily && mode.input.value === 'prove'
      const custom = !isDaily && mode.input.value === 'custom'
      const name = isDaily ? 'today' : custom || proof ? 'challenge' : (mode.input.value as Mode)
      const company = name === 'company' || proof
      return {
        mode: name,
        goal: goal.input.value,
        minutes: +length.input.value,
        count: +size.input.value,
        topic: company ? '' : topic.input.value,
        collection: proof ? proofName : custom ? 'Custom' : company ? '' : series.input.value,
        difficulty: company ? '' : difficulty.input.value,
        format: company || custom ? '' : format.input.value,
        complexity: complexity.checked,
      }
    }
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null')
      if (saved) {
        for (const [f, v] of [
          [
            mode,
            saved.collection === proofName
              ? 'prove'
              : saved.collection === 'Custom'
                ? 'custom'
                : saved.mode,
          ],
          [goal, saved.goal],
          [length, saved.minutes],
          [size, saved.count],
          [topic, saved.topic],
          [series, saved.collection],
          [format, saved.format],
          [difficulty, saved.difficulty],
        ] as const)
          if (Array.from(f.input.options).some((o) => o.value === String(v))) f.input.value = String(v)
        complexity.checked = saved.complexity !== false
      }
    } catch {}
    if (showProof) {
      mode.input.value = 'prove'
      size.input.value = '1'
      length.input.value = '0'
    }
    let busy = false,
      seq = 0
    const start = button(
      isDaily ? 'Start session' : 'Start protected exam',
      async () => {
        if (working || start.disabled || busy) return
        busy = true
        const settings = config()
        box.inert = true
        try {
          await hooks.flush()
          const data = await request<Today>('/sessions/start', { config: settings })
          try {
            localStorage.setItem(key, JSON.stringify(settings))
          } catch {}
          d.close()
          if (!isDaily) {
            hooks.enter()
            return
          }
          daily = data
          drawBar()
          await go(data.items[0])
        } catch (e) {
          note.textContent = errorText(e)
        } finally {
          busy = false
          box.inert = false
        }
      },
      'primary',
      'play',
    )
    start.id = 'sessionStart'
    async function refresh() {
      const ticket = ++seq
      const cfg = config()
      const proof = cfg.collection === proofName,
        custom = cfg.collection === 'Custom'
      filters.hidden = proof || cfg.mode === 'company'
      series.wrap.hidden = format.wrap.hidden = custom
      about.textContent = proof
        ? 'A changed rule from a problem you marked Know it. Each check waits at least 24 hours after your rating or latest submission. The method stays hidden. Your rating stays yours.'
        : custom
          ? 'Practice new rules from reviewed templates. Each skill appears at most once. Unseen versions come first.'
          : copy[cfg.mode]
      if (!isDaily)
        policy.textContent =
          'Protected · Fresh drafts, no tutoring or Run. Submit the whole set together.' +
          (cfg.minutes
            ? ' The clock continues while paused or closed. Expiry locks the last save without submitting.'
            : '')
      start.disabled = true
      note.textContent = 'Checking available tasks…'
      outline.replaceChildren()
      try {
        const plan = await request<{ eligible: number; items: Step[]; starter: boolean }>(
          '/sessions/preview',
          { config: cfg },
        )
        if (ticket !== seq || !box.isConnected) return
        const count = isDaily ? plan.items.length : cfg.count
        const insufficient = !isDaily && count > plan.eligible
        const starter = plan.starter && ['today', 'challenge', 'weakness'].includes(cfg.mode)
        note.textContent = !plan.eligible
          ? 'No eligible tasks. Change a filter.'
          : (starter ? 'Starter plan · ' : '') +
            (isDaily
              ? count + ' steps · ' + cfg.minutes + ' min'
              : plan.eligible +
                ' eligible · ' +
                (insufficient ? 'Choose a smaller set' : count + ' selected'))
        if (proof && !plan.eligible) {
          const info = await request<Options>('/variations')
          if (ticket !== seq || !box.isConnected) return
          note.textContent = info.earliest
            ? 'Your next check opens ' + dateLabel(info.earliest) + '.'
            : 'No unseen check is ready. Mark a supported problem such as W1-08 as Know it or try Custom set.'
        }
        if (insufficient && plan.eligible)
          outline.append(
            button(
              'Use ' + plan.eligible + ' available',
              () => {
                size.input.value = String(plan.eligible)
                void refresh()
              },
              'outline',
            ),
          )
        if (isDaily) for (const [index, item] of plan.items.entries()) outline.append(stepRow(item, index))
        start.disabled = insufficient || !plan.eligible
      } catch (e) {
        if (ticket === seq) note.textContent = errorText(e)
      }
    }
    box.onchange = () => void refresh()
    mode.input.onchange = () => {
      size.input.value =
        mode.input.value === 'prove'
          ? '1'
          : mode.input.value === 'company'
            ? '3'
            : mode.input.value === 'test'
              ? '10'
              : '5'
    }
    box.append(fields, about, filters)
    if (!isDaily) box.append(costs, policy)
    box.append(note, outline, start)
    // Offer the alternate session only after the plan has settled. Inserting
    // steps while the learner is clicking the offer moves its hit target.
    const firstPlan = refresh()
    if (isDaily)
      void firstPlan
        .then(() => request<Options>('/variations'))
        .then((info) => {
          if (!info.ready || !box.isConnected || !d.open) return
          const offer = button(
            'Try a delayed check · ' + proofName,
            () => {
              if (busy || working) return
              d.close()
              setup(false, true)
            },
            'outline',
            'right',
          )
          offer.id = 'delayedOffer'
          start.after(offer)
        })
        .catch(() => {}) // Optional offer. The plan itself remains usable offline.
    const past = home.recent.filter((s) => isDaily === (s.mode === 'today'))
    if (past.length) {
      const group = el('details', 'studyHistory')
      group.append(el('summary', '', isDaily ? 'Previous sessions' : 'Exam history'))
      for (const s of past)
        group.append(
          button(
            (s.collection === proofName
              ? proofName
              : s.collection === 'Custom'
                ? 'Custom set'
                : modes[s.mode]) +
              ' · ' +
              dateLabel(s.created) +
              ' · ' +
              (s.status === 'abandoned' ? 'Ended early' : s.count + (isDaily ? ' steps' : ' questions')),
            async () => {
              try {
                if (isDaily) showPlan(await request<Today>('/sessions/' + s.id + '/review'))
                else {
                  await hooks.flush()
                  sessionStorage.setItem('practice.report', s.id)
                  d.close()
                  location.reload()
                }
              } catch (e) {
                note.textContent = errorText(e)
              }
            },
            'outline',
            'clock',
          ),
        )
      group.ontoggle = () => {
        if (group.open) group.scrollIntoView({ block: 'start' })
      }
      box.append(group)
    }
  }
  async function open(isDaily: boolean) {
    if (working) return
    try {
      await hooks.flush()
      home = await request<Home>('/sessions')
      if (home.exam) {
        hooks.enter()
        return
      }
      if (!home.options) return
      daily = home.today
      drawBar()
      if (isDaily && daily) showPlan(daily)
      else setup(isDaily)
    } catch (e) {
      toast(errorText(e))
    }
  }
  today.onclick = () => void open(true)
  exams.onclick = () => void open(false)
  drawBar()
}
