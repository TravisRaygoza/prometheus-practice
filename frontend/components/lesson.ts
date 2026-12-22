import { button, el, get, icon, pressed, toast } from './ui'
import { preview } from '../editor/python'
import { company, type Example, type Problem, type SavedReference, type Snapshot, type Solution } from './practice'

export const list = (a: number[]) => '[' + a.join(', ') + ']'

// Only format the typed fixture data. Preserve quotes, whitespace and empty collections.
export function pythonValue(value: unknown, indent = 0): string {
  if (value === null) return 'None'
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value !== 'object') return JSON.stringify(value)
  const array = Array.isArray(value)
  const [open, close] = array ? ['[', ']'] : ['{', '}']
  const fields = Object.entries(value).map(
    ([key, v]) => (array ? '' : JSON.stringify(key) + ': ') + pythonValue(v, indent + 2),
  )
  const compact = open + fields.join(', ') + close
  if (compact.length + indent <= 58 && !compact.includes('\n')) return compact
  const gap = '\n' + ' '.repeat(indent)
  return open + gap + '  ' + fields.join(',' + gap + '  ') + gap + close
}
export function displayValue(value: unknown, tuple = false) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return pythonValue(value)
  if (Array.isArray(value) && value.some((v) => typeof v !== 'number' && typeof v !== 'string'))
    return pythonValue(value)
  if (Array.isArray(value)) {
    const content = value.map((v) => JSON.stringify(v)).join(', ')
    return tuple ? '(' + content + ')' : '[' + content + ']'
  }
  return JSON.stringify(value)
}

function drawExample(n: number, examples: Example[], onSelect: (index: number) => void) {
  const example = examples[n]
  const card = el('section', 'example')
  const head = el('div', 'row')
  const select = (inc: number) => {
    const index = (n + inc + examples.length) % examples.length
    const replacement = drawExample(index, examples, onSelect)
    onSelect(index)
    card.replaceWith(replacement)
    replacement.querySelectorAll('button')[inc === 1 ? 1 : 0].focus()
  }
  const prev = button('', () => select(-1), 'mini', 'left')
  const next = button('', () => select(1), 'mini', 'right')
  prev.ariaLabel = 'Previous example'
  next.ariaLabel = 'Next example'
  head.append(
    el('h3', '', 'Example ' + (n + 1)),
    el('div', 'spacer'),
    prev,
    el('small', '', n + 1 + ' / ' + examples.length),
    next,
  )
  const input = el('div', 'exampleInput')
  const output = el('div', 'exampleOutput', 'Output ')
  if (typeof example.inputs?.call === 'string') {
    input.append(el('code', 'str', example.inputs.call))
    output.append(el('code', '', String(example.expected)))
    card.append(head, input, output)
    if (example.explanation && !/^example( \d+)?$/i.test(example.explanation))
      card.append(el('p', 'reason', example.explanation))
    return card
  }
  if (example.inputs?.payload) {
    const payload = el('details', 'payload')
    payload.append(
      el('summary', '', 'View Python payload'),
      codeBox('payload = ' + pythonValue(example.inputs.payload)),
    )
    const data = example.inputs.payload
    const overview = el('div', 'payloadOverview')
    if (typeof data === 'object' && 'users' in data) {
      overview.append(
        el('strong', '', 'Cutoff ' + data.cutoff),
        el(
          'span',
          '',
          [
            [data.users, 'user'],
            [data.vouchers, 'voucher'],
            [data.events, 'event'],
          ]
            .map(([a, b]) => a.length + ' ' + b + (a.length === 1 ? '' : 's'))
            .join(' · '),
        ),
      )
    } else if (typeof data === 'object' && 'changes' in data) {
      overview.append(
        el('strong', '', 'Changed paths'),
        el('code', 'str', pythonValue(data.changes)),
        el('strong', '', 'Ownership CSV'),
        el('pre', '', data.ownershipCsv || '(empty)'),
      )
    }
    const expected = el('pre', 'expectedPayload', pythonValue(example.expected))
    card.append(
      head,
      overview,
      payload,
      el('strong', '', 'Expected return'),
      expected,
      el('p', 'reason', example.explanation),
    )
    return card
  }
  const entries = example.inputs ?? { nums: example.nums, target: example.target }
  for (const [name, value] of Object.entries(entries)) {
    const line = el('div', '', name + ' = ')
    line.append(el('code', 'str', displayValue(value)))
    input.append(line)
  }
  card.append(head, input)
  if (example.nums && Array.isArray(example.expected)) {
    const nums = el('div', 'numbers')
    const pair = example.expected as number[]
    example.nums.forEach((v, i) => {
      const cell = el('div', pair.includes(i) ? 'chosen' : '')
      cell.append(el('span', '', String(v)), el('small', '', String(i)))
      nums.append(cell)
    })
    nums.setAttribute('aria-label', 'Values above their zero-based indices')
    card.append(nums)
  }
  output.append(el('code', '', displayValue(example.expected, !!example.inputs)))
  card.append(output, el('p', 'reason', example.explanation))
  return card
}
export function describe(p: Problem, onSelect: (index: number) => void) {
  const a = get('article')
  a.replaceChildren()
  if (p.group.startsWith('W') && !p.retry) {
    const context = el('details', 'topic')
    context.append(el('summary', '', 'Related pattern · LeetCode #' + p.number),
      el('p', '', p.tags.join(' · ') + '. The related exercise can require different inputs or a different return value. Use the requirements below.'))
    a.append(context)
  }
  for (const block of p.description.split('\n\n')) {
    const para = el('p')
    block
      .split(
        /\b(nums|target|indices|threshold|amounts|senders|required|payload|cutoff|event_id|ownershipCsv|changes|counts|unowned|reviewer|s|t)\b/,
      )
      .forEach((v) => {
        if (
          [
            'nums',
            'target',
            'threshold',
            'amounts',
            'senders',
            'required',
            'payload',
            'cutoff',
            'event_id',
            'ownershipCsv',
            'changes',
            'counts',
            'unowned',
            'reviewer',
            's',
            't',
          ].includes(v)
        )
          para.append(el('code', 'inline', v))
        else if (v === 'indices') para.append(el('strong', '', v))
        else para.append(v)
      })
    a.append(para)
  }
  if (!p.retry && p.returnRules?.length) {
    const compare = el('details', 'compareReturns')
    compare.append(el('summary', '', 'Compare returns'))
    for (const { variant, rule } of p.returnRules) {
      const row = el('p')
      row.append(el('strong', '', variant === 'classic' ? 'Classic #' + p.number : 'Real World'), rule)
      compare.append(row)
    }
    a.append(compare)
  }
  const rules = el('ul', 'constraints')
  p.constraints.forEach((r) => rules.append(el('li', '', r)))
  const tags = el('details', 'topic')
  const chips = el('div', 'row')
  for (const tag of p.tags) chips.append(el('span', 'chip', tag))
  tags.append(el('summary', '', 'Topics'), chips)
  a.append(drawExample(0, p.examples, onSelect), el('h3', '', 'Constraints'), rules)
  if (!p.retry) {
    a.append(tags)
    if (p.followupCount)
      a.append(
        button('View follow-ups · assisted', () => get('solutions').click(), 'small followLink', 'right'),
      )
  }
}

export function codeBox(code: string) {
  const card = el('div', 'codebox')
  const actions = el('div', 'row')
  actions.append(
    el('small', '', 'Python'),
    el('div', 'spacer'),
    button(
      'Copy',
      async () => {
        try {
          await navigator.clipboard.writeText(code)
          toast('Copied Python code')
        } catch {
          toast('Clipboard unavailable. Select the code to copy it.')
        }
      },
      'small',
      'copy',
    ),
  )
  card.append(actions, preview(code))
  return card
}
export function solutions(items: Solution[], hints: string[], followups: string[], saved: SavedReference[] = []) {
  const a = get('article')
  a.replaceChildren(el('p', 'muted', 'Solutions viewed. This attempt counts as assisted.'))
  hints.forEach((hint, i) => {
    const section = el('details', 'topic')
    section.append(el('summary', '', 'Hint ' + (i + 1)), el('p', '', hint))
    a.append(section)
  })
  for (const copy of saved) {
    const section = el('section', 'solution')
    section.append(
      el('h3', '', copy.title),
      el('small', 'muted', copy.archiveId ? 'Your saved solution · Imported from Jun Li' : 'Your saved solution'),
      codeBox(copy.code),
    )
    a.append(section)
  }
  if (followups.length) {
    const list = el('ol', 'followups')
    for (const text of followups) list.append(el('li', '', text))
    a.append(el('h3', '', 'Follow-ups'), list)
  }
  for (const sol of items) {
    const section = el('section', 'solution')
    const cost = el('div', 'cost')
    cost.append(el('span', '', 'Time ' + sol.time), el('span', '', 'Space ' + sol.space))
    section.append(el('h3', '', sol.title), cost, el('p', '', sol.explanation), codeBox(sol.code))
    a.append(section)
  }
}
const verbs = { submit: 'Submission', run: 'Example run', reset: 'Before reset' }
export const dateLabel = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
export function timeline(
  items: Snapshot[],
  restore: (item: Snapshot) => void,
  details: (item: Snapshot) => void,
) {
  const a = get('article')
  a.replaceChildren(
    el(
      'p',
      'muted',
      items.length
        ? 'Recent runs, submissions and drafts saved before a reset.'
        : 'Run your draft or submit it to see your first result here.',
    ),
  )
  for (const item of items) {
    const record = el('details', 'record')
    const label = el('summary')
    const badge = el('span', item.status, item.status)
    const info = el('span', '', verbs[item.action])
    info.append(
      el(
        'small',
        '',
        dateLabel(item.createdAt) +
          ' · Revision ' +
          item.revision +
          (item.retry ? ' · Independent retry' : '') +
          (item.assisted ? ' · Assisted' : ''),
      ),
    )
    label.append(icon('clock'), info, el('div', 'spacer'), badge)
    const actions = el('div', 'row')
    if (item.action !== 'reset') actions.append(button('Results', () => details(item), 'outline'))
    actions.append(button('Restore code', () => restore(item), 'outline', 'reset'))
    record.addEventListener('toggle', () => {
      if (record.open && !record.querySelector('.codebox')) record.insertBefore(codeBox(item.code), actions)
    })
    record.append(label, actions)
    a.append(record)
  }
}
export function setSummary(p: Problem) {
  const classic = p.variant === 'classic'
  const voucher = company(p) && !!p.twinId
  get('realWorld').textContent = voucher ? 'Function' : 'Real World'
  get('classic').textContent = voucher ? 'Method' : 'Classic'
  get('title').textContent = (classic ? '#' + p.number + ' ' : '') + p.title
  get('variants').hidden = !p.twinId
  const more = get<HTMLSelectElement>('otherClassics')
  more.hidden = p.retry || !p.versions.length
  more.replaceChildren()
  if (!more.hidden) {
    if (!classic) more.add(new Option('Related Classic versions', ''))
    for (const v of p.versions)
      more.add(new Option('#' + v.number + ' · ' + v.title, v.id, false, v.id === p.id))
  }
  pressed(get('classic'), !!p.twinId && (classic || p.variant === 'method'))
  pressed(get('realWorld'), !!p.twinId && !classic && p.variant !== 'method')
  get('difficulty').dataset.level = p.difficulty
  document.title = p.title + ' · Prometheus Practice'
  get('difficulty').textContent = p.difficulty === 'Unknown' ? 'Practice' : p.difficulty
  const source = get('source')
  source.textContent = p.group.startsWith('W')
    ? 'Week ' + p.group[1] + '   /   ' + p.group
    : p.group.startsWith('P-') ? p.group + '   /   ' + p.source.catalog : p.source.catalog
  source.title = p.group.startsWith('W') ? 'Shared pattern only. Follow the return rules in this exercise.' : ''
  get('solved').hidden = !p.solved
  pressed(get('flag'), p.flagged)
  get('flag').title = p.flagged ? 'Remove practice flag' : 'Flag for practice'
  const face = get('rate')
  const state = p.rating ?? 'unset'
  const title = {
    known: 'Know it',
    practice: 'Need practice',
    learn: 'Need to understand',
    unset: 'Rate your understanding',
  }[state]
  face.dataset.rating = state
  face.title = title + ' · Click to change'
  face.ariaLabel = face.title
  const svg = icon('face'),
    path = svg.firstElementChild!
  path.setAttribute(
    'd',
    path.getAttribute('d') +
      {
        known: 'M8 14q4 5 8 0',
        practice: 'M8 15l2-1 2 2 2-2 2 1',
        learn: 'M8 16q4-5 8 0',
        unset: 'M9 14.5q3 2 6 0',
      }[state],
  )
  face.replaceChildren(svg)
  get('helpStatus').textContent = p.retry
    ? 'Independent retry'
    : p.assisted
      ? 'Assisted attempt'
      : 'Practice'
}
