import './bank.css'
import { ApiError, request } from '../components/practice'
import { button, el, get, icon, modal, pressed } from '../components/ui'
import { dateLabel } from '../components/lesson'

type Card = { id: string; company: string; title: string; kind: string; source: string; url: string }
type Attempt = {
  id: string
  cardId: string
  stage: 'answer' | 'followup' | 'debrief'
  answer: string
  followupAnswer: string
  rating: '' | 'practice' | 'confident'
  revision: number
  updated: string
  assisted: boolean
}
type Index = { items: Card[]; attempts: Attempt[] }
type Detail = {
  attempt: Attempt
  card: Card & {
    prompt: string
    followup?: string
    rubric?: string[]
    reference?: string
    codingId?: string
  }
}
const labels = { answer: 'Answer', followup: 'Follow-up', debrief: 'Debrief' }
const ratings = { practice: 'Needs practice', confident: 'Confident' }
const pageSize = 16
const limit = 6000

function menu(id: string, title: string, options: string[]) {
  const select = el('select')
  select.id = id
  select.ariaLabel = title
  select.add(new Option(title, ''))
  for (const item of [...new Set(options)].sort()) select.add(new Option(item, item))
  return select
}

function past(index: Index, id: string) {
  return index.attempts.filter((a) => a.cardId === id).sort((a, b) => b.updated.localeCompare(a.updated))
}

function disclosure(title: string, ...content: Node[]) {
  const details = el('details')
  details.append(el('summary', '', title), ...content)
  return details
}

function provenance(card: Card) {
  const source = disclosure('Source & context', el('p', '', card.source))
  if (card.url) {
    try {
      const url = new URL(card.url)
      if (url.protocol === 'https:' && !url.username && !url.password) {
        const open = el('a', '', 'Open source on ' + url.hostname)
        open.href = url.href
        open.target = '_blank'
        open.rel = 'noopener noreferrer'
        source.append(open)
      }
    } catch {
      /* The original source note is sufficient without a valid URL. */
    }
  }
  return source
}

function progress(stage: Attempt['stage']) {
  const steps = el('ol', 'bankSteps')
  steps.ariaLabel = 'Interview progress'
  let completed = true
  for (const [id, title] of Object.entries(labels)) {
    const step = el('li', '', title)
    if (id === stage) {
      step.setAttribute('aria-current', 'step')
      completed = false
    }
    if (completed) step.prepend(icon('check'))
    steps.append(step)
  }
  return steps
}

function review(card: Detail['card'], a: Attempt, rate: (value: Attempt['rating']) => void) {
  const section = el('section', 'bankReview')
  section.append(
    disclosure(
      'Opening question & answer',
      el('p', 'bankCopy', card.prompt),
      el('p', 'bankQuote', a.answer),
    ),
    disclosure(
      'Follow-up & answer',
      el('p', 'bankCopy', card.followup!),
      el('p', 'bankQuote', a.followupAnswer),
    ),
    el('h4', '', 'Review your answers'),
    el(
      'p',
      'bankHint',
      'Compare both responses with these criteria. Your self-check stays separate from test scores.',
    ),
  )
  const rubric = el('ul', 'bankRubric')
  for (const criterion of card.rubric!) rubric.append(el('li', '', criterion))
  section.append(rubric)
  if (card.reference) section.append(disclosure('Reference notes', el('p', 'bankCopy', card.reference)))
  const assessment = el('div', 'row bankScore')
  assessment.role = 'group'
  assessment.ariaLabel = 'Your self-check'
  for (const value of ['practice', 'confident'] as const) {
    const mark = button(ratings[value], () => rate(value))
    pressed(mark, a.rating === value)
    mark.dataset.rating = value
    assessment.append(mark)
  }
  section.append(assessment)
  return section
}

function directory(index: Index, back: () => void, enter: (card: Card, attempt?: Attempt) => void) {
  const body = el('div', 'bankDirectory')
  const lead = el('div', 'row bankLead')
  lead.append(
    button('Problems', back, 'small', 'left'),
    el('span', 'bankHint', 'Interview practice · Self-review'),
  )
  const search = el('input')
  search.type = 'search'
  search.placeholder = 'Search by track, title or ID'
  search.id = 'bankSearch'
  search.ariaLabel = 'Search practice interviews'
  const filters = el('div', 'bankFilters')
  const company = menu(
    'bankCompany',
    'All tracks',
    index.items.map((c) => c.company),
  )
  const kind = menu(
    'bankKind',
    'All types',
    index.items.map((c) => c.kind),
  )
  const state = menu('bankProgress', 'Any progress', [])
  for (const [value, label] of Object.entries({
    new: 'Unseen',
    active: 'In progress',
    debrief: 'Reviewed',
    ...ratings,
  }))
    state.add(new Option(label, value))
  filters.append(company, kind, state)
  const pager = el('div', 'row bankPager')
  const summary = el('span', 'bankHint')
  summary.role = 'status'
  const prev = button('', () => render(page - 1), 'mini', 'left')
  const next = button('', () => render(page + 1), 'mini', 'right')
  prev.ariaLabel = 'Previous interviews'
  next.ariaLabel = 'More interviews'
  const reset = button(
    'Reset',
    () => {
      company.value = kind.value = state.value = search.value = ''
      render()
      search.focus()
    },
    'small',
  )
  pager.append(summary, el('div', 'spacer'), reset, prev, next)
  const rows = el('div', 'bankRows')
  const hint = el(
    'p',
    'bankHint',
    'Talk through an original exercise, respond to a follow-up, then check your explanation against the rubric.',
  )
  body.append(lead, search, filters, pager, rows, hint)
  let page = 0
  let selected = ''
  const latestByCard = new Map<string, Attempt>()
  function render(pos = 0) {
    const query = search.value.trim().toLowerCase().split(/\s+/)
    const matches = []
    for (const card of index.items) {
      if ((company.value && card.company !== company.value) || (kind.value && card.kind !== kind.value))
        continue
      const terms = [card.company, card.title, card.kind, card.id].join(' ').toLowerCase()
      if (!query.every((t) => terms.includes(t))) continue
      const latest = latestByCard.get(card.id)
      const status = !latest ? 'new' : latest.stage === 'debrief' ? 'debrief' : 'active'
      if (state.value && state.value !== status && state.value !== latest?.rating) continue
      matches.push({ card, latest, status })
    }
    page = Math.max(0, Math.min(pos, Math.ceil(matches.length / pageSize) - 1))
    const start = page * pageSize,
      end = Math.min(matches.length, start + pageSize)
    prev.disabled = page === 0
    next.disabled = end === matches.length
    summary.textContent = matches.length ? start + 1 + '–' + end + ' of ' + matches.length : 'No matches'
    rows.replaceChildren()
    if (!matches.length) rows.append(el('p', 'bankEmpty', 'Try a different topic or reset the filters.'))
    for (const { card, latest, status } of matches.slice(start, end)) {
      const row = button(
        '',
        () => {
          selected = card.id
          enter(card, latest)
        },
        'bankRow',
      )
      row.dataset.card = card.id
      const caption = el('span')
      caption.append(el('small', '', card.company + ' · ' + card.kind), el('strong', '', card.title))
      const tag = el(
        'span',
        'bankTag',
        latest?.rating
          ? ratings[latest.rating]
          : status === 'active'
            ? 'Resume'
            : status === 'debrief'
              ? 'Review'
              : 'Start',
      )
      tag.dataset.status = latest?.rating || status
      row.append(caption, tag, icon('right'))
      rows.append(row)
    }
    rows.scrollTop = 0
  }
  search.oninput = () => render()
  filters.onchange = () => render()
  return {
    body,
    show() {
      // Preserve unfinished work even when an older debrief was re-rated.
      latestByCard.clear()
      for (const a of index.attempts) {
        const previous = latestByCard.get(a.cardId)
        const active = a.stage !== 'debrief'
        const unfinished = previous?.stage !== 'debrief'
        if (!previous || (active !== unfinished ? active : a.updated > previous.updated))
          latestByCard.set(a.cardId, a)
      }
      render(page)
      const target = [...rows.querySelectorAll<HTMLButtonElement>('.bankRow')].find(
        (r) => r.dataset.card === selected,
      )
      ;(target || search).focus()
    },
  }
}

export function interviewBank(
  back: () => void,
  ask: (attemptId: string) => void,
  resumeId?: string,
  runCode?: (id: string) => void,
) {
  const root = el('div', 'bank')
  const dialog = modal('Practice interviews', root)
  dialog.scrollTop = 0
  const index: Index = { items: [], attempts: [] }
  let list: ReturnType<typeof directory>
  let detail: Detail | undefined
  let edit: HTMLTextAreaElement | undefined
  let status = el('small', 'bankStatus')
  const notice = el('div', 'bankNotice')
  notice.role = 'alert'
  notice.hidden = true
  let timer = 0,
    busy = false
  let saving: Promise<void> | undefined
  const life = new AbortController()
  const alive = () => dialog.open && root.isConnected && !life.signal.aborted

  function remember(data: Detail) {
    detail = data
    const i = index.attempts.findIndex((a) => a.id === data.attempt.id)
    if (i < 0) index.attempts.push(data.attempt)
    else index.attempts[i] = data.attempt
  }
  function dirty() {
    if (!detail || !edit) return false
    const a = detail.attempt
    return (a.stage === 'answer' ? a.answer : a.followupAnswer) !== edit.value
  }
  function state(key: string, label: string) {
    status.dataset.state = key
    status.textContent = label
  }
  function error(e: unknown) {
    if (!alive()) return
    if (dirty()) state('failed', 'Unsaved')
    const conflict = e instanceof ApiError && e.status === 409
    const reason = e instanceof Error ? e.message : 'Could not open this interview.'
    notice.replaceChildren(el('p', '', reason))
    if (dirty() && edit) {
      const discard = button('Discard unsaved edits', () => dialog.close(), 'small')
      discard.id = 'bankDiscard'
      notice.append(
        button(
          'Select answer',
          () => {
            edit?.focus()
            edit?.select()
          },
          'small',
          'copy',
        ),
        discard,
      )
      if (!conflict) notice.append(button('Retry save', () => void act(() => {}), 'small', 'reset'))
    }
    notice.hidden = false
    notice.scrollIntoView({ block: 'nearest' })
  }
  async function update(stage: Attempt['stage'], rating: Attempt['rating']) {
    const a = detail!.attempt
    const data = await request<Detail>('/interviews/' + encodeURIComponent(a.id), {
      revision: a.revision,
      stage,
      rating,
      answer: a.stage === 'answer' ? edit!.value : a.answer,
      followupAnswer: a.stage === 'followup' ? edit!.value : a.followupAnswer,
    })
    if (alive()) remember(data)
  }
  async function save() {
    while (alive() && dirty()) await update(detail!.attempt.stage, detail!.attempt.rating)
    state('saved', 'Saved')
    notice.hidden = true
  }
  function flush() {
    clearTimeout(timer)
    if (!saving && dirty())
      saving = save().finally(() => {
        saving = undefined
      })
    return saving
  }
  function pending() {
    clearTimeout(timer)
    if (!saving && !dirty()) {
      notice.hidden = true
      state('saved', 'Saved')
      return
    }
    state('pending', 'Saving…')
    timer = window.setTimeout(() => flush()?.catch(error), 350)
  }
  // Drain autosave before freezing an answer, restarting or opening the tutor.
  async function act(fn: () => void | Promise<void>) {
    if (busy || !alive()) return
    busy = true
    const before = edit
    if (before) before.readOnly = true
    root.setAttribute('aria-busy', 'true')
    try {
      await flush()
      if (alive()) {
        notice.hidden = true
        await fn()
      }
    } catch (e) {
      error(e)
    } finally {
      if (before) before.readOnly = false
      busy = false
      root.removeAttribute('aria-busy')
    }
  }
  function leave() {
    if (!detail && !busy) dialog.close()
    else void act(() => dialog.close())
  }
  dialog.onkeydown = (e) => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      leave()
    }
  }
  get('close').onclick = leave
  dialog.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault()
      leave()
    },
    { signal: life.signal },
  )
  dialog.addEventListener(
    'close',
    () => {
      clearTimeout(timer)
      life.abort()
    },
    { once: true, signal: life.signal },
  )
  window.addEventListener(
    'beforeunload',
    (e) => {
      if (alive() && (dirty() || saving || busy)) {
        e.preventDefault()
        e.returnValue = true
      }
    },
    { signal: life.signal },
  )
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && alive()) void flush()?.catch(error)
    },
    { signal: life.signal },
  )

  function browse() {
    detail = undefined
    edit = undefined
    delete root.dataset.stage
    root.replaceChildren(notice, list.body)
    dialog.scrollTop = 0
    list.show()
  }
  async function enter(card: Card, id?: string) {
    const data = await request<Detail>(
      id ? '/interviews/' + encodeURIComponent(id) : '/interviews',
      id ? undefined : { cardId: card.id },
    )
    if (!alive()) return
    remember(data)
    display()
  }
  function display() {
    const { attempt: a, card } = detail!
    edit = undefined
    const bar = el('div', 'row bankBar')
    status = el('small', 'bankStatus')
    status.role = 'status'
    status.id = 'bankSave'
    state('saved', 'Saved')
    const go = button('Interviews', () => void act(browse), 'small', 'left')
    go.id = 'bankBack'
    bar.append(go, el('div', 'spacer'), status)
    const history = past(index, card.id)
    if (history.length > 1) {
      const select = el('select')
      select.ariaLabel = 'Previous rehearsals'
      select.id = 'bankHistory'
      for (const record of history) {
        const label = [
          dateLabel(record.updated),
          labels[record.stage],
          record.rating ? ratings[record.rating] : '',
          record.assisted ? 'Assisted' : '',
          record.answer.slice(0, 36),
        ]
          .filter(Boolean)
          .join(' · ')
        select.add(new Option(label, record.id))
      }
      select.value = a.id
      select.onchange = () => {
        const id = select.value
        select.value = a.id
        void act(() => enter(card, id))
      }
      bar.append(select)
    }
    const summary = el('div', 'row bankAbout')
    summary.append(
      el('span', '', card.company + ' · ' + card.kind + (a.assisted ? ' · Assisted' : '')),
      provenance(card),
    )
    const title = el('h3', 'bankTitle', card.title)
    title.tabIndex = -1
    const body = el('div', 'bankBody')
    const controls = el('div', 'row bankActions')
    const tutor = button(
      'Ask Prometheus',
      () =>
        void act(() => {
          dialog.close()
          ask(a.id)
        }),
      'outline',
      'star',
    )
    tutor.id = 'bankAsk'
    tutor.title = 'Prepare a question in chat. Sending it records help on this rehearsal.'
    const codingId = card.codingId
    if (codingId && runCode) {
      const code = button(
        'Open coding version',
        () =>
          void act(() => {
            dialog.close()
            runCode(codingId)
          }),
        'small',
        'tests',
      )
      code.id = 'bankCoding'
      controls.append(code)
    }
    controls.append(tutor)
    if (a.stage === 'debrief') {
      body.append(
        review(
          card,
          a,
          (value) =>
            void act(async () => {
              await update('debrief', value)
              if (!alive()) return
              for (const mark of body.querySelectorAll<HTMLButtonElement>('.bankScore button'))
                pressed(mark, mark.dataset.rating === value)
              state('saved', 'Saved')
            }),
        ),
      )
      const again = button('Practice again', () => void act(() => enter(card)), 'primary', 'reset')
      again.id = 'bankAgain'
      controls.append(again)
    } else {
      const first = a.stage === 'answer'
      if (!first)
        body.append(
          disclosure(
            'Opening question & answer',
            el('p', 'bankCopy', card.prompt),
            el('p', 'bankQuote', a.answer),
          ),
        )
      const question = el('div', 'bankCopy', first ? card.prompt : card.followup!)
      question.id = 'bankQuestion'
      const input = (edit = el('textarea'))
      input.id = 'bankAnswer'
      input.setAttribute('aria-describedby', question.id)
      input.value = first ? a.answer : a.followupAnswer
      input.maxLength = limit
      input.spellcheck = false
      input.rows = 5
      input.placeholder = first ? 'Explain your approach in your own words.' : 'Build on your first answer.'
      const row = el('div', 'row bankWrite')
      const label = el('label', '', first ? 'Your answer' : 'Your follow-up')
      label.htmlFor = input.id
      const size = el('small')
      row.append(label, size)
      const proceed = button(
        first ? 'See follow-up' : 'Review answers',
        () =>
          void act(async () => {
            if (!input.value.trim()) return
            await update(first ? 'followup' : 'debrief', '')
            if (alive()) display()
          }),
        'primary',
        'right',
      )
      proceed.id = 'bankNext'
      const check = () => {
        size.textContent = input.value.length + ' / ' + limit
        proceed.disabled = !input.value.trim()
      }
      check()
      input.oninput = () => {
        check()
        pending()
      }
      input.onpaste = (event) => {
        const data = event.clipboardData?.getData('text/plain')
        if (data && input.value.length - input.selectionEnd + input.selectionStart + data.length > limit) {
          event.preventDefault()
          notice.replaceChildren(
            el('p', '', 'Paste a shorter excerpt. The answer limit is ' + limit + ' characters.'),
          )
          notice.hidden = false
        }
      }
      controls.append(proceed)
      const help = el('p', 'bankHint', 'Moving on locks this answer. Close any time to resume later.')
      help.id = 'bankHint'
      proceed.setAttribute('aria-describedby', help.id)
      body.append(question, row, help, input)
    }
    root.dataset.stage = a.stage
    const sheet = el('section', 'bankSheet')
    sheet.ariaLabel = 'Rehearsal'
    sheet.append(progress(a.stage), summary, title, body)
    root.replaceChildren(bar, notice, sheet, controls)
    dialog.scrollTop = 0
    title.focus({ preventScroll: true })
  }
  async function init() {
    const message = el('p', 'bankHint', 'Opening interviews…')
    message.role = 'status'
    notice.hidden = true
    root.replaceChildren(notice, message)
    try {
      Object.assign(index, await request<Index>('/interviews'))
      if (!alive()) return
      list = directory(
        index,
        () => {
          if (!busy) {
            life.abort()
            back()
          }
        },
        (card, attempt) => void act(() => enter(card, attempt?.id)),
      )
      browse()
      const record = index.attempts.find((a) => a.id === resumeId)
      const item = index.items.find((c) => c.id === record?.cardId)
      if (item && record) void act(() => enter(item, record.id))
    } catch (e) {
      if (!alive()) return
      message.replaceChildren(button('Try again', () => void init(), 'outline', 'reset'))
      error(e)
    }
  }
  void init()
}
