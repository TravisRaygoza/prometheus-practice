import './explore.css'
import { button, el, icon, modal } from './ui'
import { request } from './practice'

type Entry = { number: number; title: string; difficulty: string; topics: string[]; runnable: boolean }
type Link = { entry: Entry; reason: string }
interface Detail {
  entry: Entry
  summary: string
  prompts: string[]
  source: string
  versions: Array<{ problemId: string; group: string }>
  prerequisites: Link[]
  warmups: Link[]
  related: Link[]
  next: Link[]
}
interface Page {
  start: number
  page: number
  pages: number
  total: number
  topics: string[]
  items: Entry[]
}

function menu(title: string, options: Record<string, string>) {
  const select = el('select')
  select.ariaLabel = title
  select.add(new Option(title, ''))
  for (const [value, label] of Object.entries(options)) select.add(new Option(label, value))
  return select
}
function line(entry: Entry, go: () => void, reason = '') {
  const item = button('', go, 'atlasEntry')
  item.dataset.lc = String(entry.number)
  const caption = el('span')
  caption.append(
    el('strong', '', '#' + entry.number + ' ' + entry.title),
    el('small', '', reason || entry.topics.slice(0, 3).join(' · ')),
  )
  const tag = el('span', 'atlasLabel', entry.difficulty)
  tag.dataset.level = entry.difficulty
  tag.append(el('small', '', entry.runnable ? 'Practice' : 'Index only'))
  item.append(caption, tag, icon('right'))
  return item
}

export function exploreLeetCode(open: (id: string) => void, back: () => void) {
  const panel = el('div', 'atlas')
  const dialog = modal('Week map', panel)
  const intro = el('div', 'atlasIntro')
  intro.append(
    button('Problems', back, 'small', 'left'),
    el('small', '', 'Weeks 1–8 · Numbers identify related LeetCode exercises. Read the local return contract.'),
  )
  const search = el('input')
  search.type = 'search'
  search.id = 'atlasSearch'
  search.ariaLabel = 'Search by related LeetCode number, exercise or topic'
  search.maxLength = 128
  search.placeholder = 'Number, title or topic'
  const choices = el('div', 'atlasChoices')
  const topic = menu('All topics', {})
  const difficulty = menu('All levels', { Easy: 'Easy', Medium: 'Medium', Hard: 'Hard' })
  const scope = menu('All questions', {
    runnable: 'Practice here',
    paths: 'With prerequisites',
  })
  choices.append(topic, difficulty, scope)
  const results = el('div', 'atlasResults')
  const status = el('small')
  status.role = 'status'
  const prev = button('', () => void load(page - 1), 'mini', 'left')
  const next = button('', () => void load(page + 1), 'mini', 'right')
  prev.ariaLabel = 'Previous results'
  next.ariaLabel = 'Next results'
  const pager = el('div', 'row atlasPager')
  pager.append(status, el('div', 'spacer'), prev, next)
  const list = el('div', 'atlasList')
  list.append(intro, search, choices, pager, results)
  const detail = el('div', 'atlasCard')
  const trail: number[] = []
  let ticket = 0,
    page = 1,
    debounce = 0
  const current = (key: number) => dialog.open && panel.isConnected && ticket === key
  const reason = (error: unknown) =>
    error instanceof Error ? error.message : 'Could not read the local index.'
  function showResults() {
    ticket++
    panel.replaceChildren(list)
    trail.length = 0
    dialog.scrollTop = 0
    search.focus()
  }
  async function load(target = 1) {
    const key = ++ticket
    const params = new URLSearchParams({ page: String(target) })
    for (const [name, field] of Object.entries({ topic, difficulty, scope, q: search }))
      if (field.value.trim()) params.set(name, field.value.trim())
    status.textContent = 'Loading…'
    prev.disabled = next.disabled = true
    results.replaceChildren()
    try {
      const data = await request<Page>('/explore?' + params)
      if (!current(key)) return
      if (topic.options.length === 1) for (const name of data.topics) topic.add(new Option(name, name))
      page = data.page
      status.textContent = data.total
        ? data.start +
          1 +
          '–' +
          (data.start + data.items.length) +
          ' of ' +
          data.total.toLocaleString('en-US')
        : 'No matches'
      prev.disabled = page <= 1
      next.disabled = page >= data.pages
      for (const entry of data.items) results.append(line(entry, () => void inspect(entry.number)))
      if (!data.total) {
        const reset = button(
          'Clear filters',
          () => {
            topic.value = difficulty.value = scope.value = search.value = ''
            void load()
            search.focus()
          },
          'outline',
        )
        results.append(
          el(
            'p',
            'muted',
            'Try another term or broaden your filters. Only the weekly exercises are indexed.',
          ),
          reset,
        )
      }
      results.scrollTop = 0
    } catch (error) {
      if (current(key)) {
        status.textContent = reason(error)
        results.append(button('Try again', () => void load(target), 'outline'))
      }
    }
  }
  function goBack() {
    const selected = trail.pop()
    const previous = trail.pop()
    if (previous) void inspect(previous, selected)
    else {
      showResults()
      if (selected) results.querySelector<HTMLButtonElement>('[data-lc="' + selected + '"]')?.focus()
    }
  }
  async function inspect(n: number, restore?: number) {
    clearTimeout(debounce)
    const key = ++ticket
    trail.push(n)
    const nav = el('div', 'atlasIntro')
    const ret = button(trail.length > 1 ? 'Back' : 'Results', goBack, 'small', 'left')
    nav.append(ret)
    if (trail.length > 1) nav.append(button('All results', showResults, 'small', 'library'))
    const state = el('p', 'muted', 'Opening #' + n + '…')
    state.role = 'status'
    detail.replaceChildren(nav, state)
    panel.replaceChildren(detail)
    dialog.scrollTop = 0
    ret.focus()
    try {
      const card = await request<Detail>('/explore/' + n)
      if (!current(key)) return
      const entry = card.entry
      state.textContent = entry.difficulty + ' · ' + entry.topics.join(' · ')
      const heading = el('h3', '', '#' + n + ' ' + entry.title)
      heading.tabIndex = -1
      detail.append(heading)
      if (card.summary) detail.append(el('p', '', card.summary))
      const actions = el('div', 'atlasLaunch')
      for (const v of card.versions) {
        const launch = button(
          'Practice · ' + v.group,
          () => {
            dialog.close()
            open(v.problemId)
          },
          'primary',
          'play',
        )
        launch.dataset.exercise = v.problemId
        actions.append(launch)
      }
      if (card.versions.length) detail.append(actions)
      else
        detail.append(
          el(
            'p',
            'atlasNotice',
            'Index only · No graded editor for this number. Look for Practice on a related question.',
          ),
        )
      function links(title: string, items: Link[]) {
        if (!items.length) return
        detail.append(el('h4', '', title))
        for (const { entry, reason } of items)
          detail.append(line(entry, () => void inspect(entry.number), reason))
      }
      links('Build on these problems', card.prerequisites)
      links('Easier topic drills', card.warmups)
      if (card.prompts.length) {
        detail.append(el('h4', '', 'Questions to think about'))
        for (const prompt of card.prompts) detail.append(el('p', 'atlasPrompt', prompt))
      }
      links('Related by topic', card.related)
      links('Use this idea next', card.next)
      detail.append(
        el(
          'small',
          'atlasSource',
          card.source +
            ' · Local study notes and topic suggestions. Check the original requirements before submitting externally.',
        ),
      )
      const focus = restore ? detail.querySelector<HTMLButtonElement>('[data-lc="' + restore + '"]') : null
      if (focus) focus.focus()
      else heading.focus({ preventScroll: true })
    } catch (error) {
      if (current(key)) state.textContent = reason(error)
    }
  }
  search.oninput = () => {
    ticket++
    clearTimeout(debounce)
    results.replaceChildren()
    status.textContent = 'Searching…'
    prev.disabled = next.disabled = true
    debounce = window.setTimeout(() => {
      if (panel.isConnected && dialog.open) void load()
    }, 125)
  }
  choices.onchange = () => {
    clearTimeout(debounce)
    void load()
  }
  showResults()
  void load()
}
