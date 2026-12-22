import { button, el, get, icon, pressed } from './ui'
import { list, displayValue, pythonValue } from './lesson'
import type { Problem, Snapshot } from './practice'

export function panel(
  problem: Problem,
  run: Snapshot | undefined,
  showResults: boolean,
  index: number,
  pick: (i: number) => void,
) {
  const body = get('testBody')
  pressed(get('cases'), !showResults)
  pressed(get('results'), showResults)
  body.replaceChildren()
  if (showResults && !run) {
    body.append(el('p', 'muted', 'Run the examples or submit your draft to see results.'))
    return
  }
  const record = showResults ? run : undefined
  const rows = record?.results ?? problem.examples
  if (record) {
    const summary = el('div', 'row verdict')
    const count = rows.length
      ? rows.filter((r) => 'passed' in r && r.passed).length + ' / ' + rows.length + ' passed'
      : record.status
    summary.append(
      el('strong', record.status, count),
      el(
        'small',
        '',
        (record.action === 'submit' ? 'Submission' : 'Examples') +
          ' · Revision ' +
          record.revision +
          (record.assisted ? ' · Assisted' : ''),
      ),
    )
    body.append(summary, el('div', 'historical', 'Previous draft · These results belong to earlier code.'))
    if (record.message) body.append(el('p', '', record.message))
    if (!rows.length) return
  }
  const tabs = el('div', 'caseTabs')
  rows.forEach((item, i) => {
    const key = button('Case ' + (i + 1), () => pick(i), 'case')
    if ('passed' in item) {
      key.classList.add(item.passed ? 'passed' : 'failed')
      key.prepend(icon(item.passed ? 'check' : 'x'))
      key.ariaLabel = key.textContent + (item.passed ? ' passed' : ' failed')
    }
    pressed(key, index === i)
    tabs.append(key)
  })
  const row = rows[index]
  const fields = el('div', 'fields')
  function field(name: string, value: string, css = '') {
    const wrap = el('div', css)
    wrap.append(el('small', '', name), el('pre', '', value))
    fields.append(wrap)
  }
  const literal = typeof row.inputs?.call === 'string'
  if (literal) {
    fields.classList.add('libraryFields')
    field('Input', String(row.inputs!.call), 'wide')
  } else if (row.inputs?.payload) {
    fields.classList.add('payloadFields')
    const label = el('details', 'payloadCase')
    label.open = !('passed' in row)
    label.append(el('summary', '', 'Input · payload'), el('pre', '', pythonValue(row.inputs.payload)))
    fields.append(label)
  } else if (row.inputs) {
    for (const [key, value] of Object.entries(row.inputs)) {
      field(key, displayValue(value), displayValue(value).length > 35 ? 'wide' : '')
    }
  } else {
    field('nums', list(row.nums!))
    field('target', String(row.target))
  }
  const expected = literal
    ? String(row.expected)
    : displayValue(row.expected, !!row.inputs && !row.inputs.payload)
  if ('passed' in row) {
    if (row.error) field('Python', row.error, 'wide failed')
    else
      field(
        'Your output',
        literal
          ? String(row.value)
          : row.inputs
            ? displayValue(row.value, row.kind === 'tuple')
            : JSON.stringify(row.value),
        row.passed ? 'passed' : 'failed',
      )
    field(row.inputs ? 'Expected' : 'Expected pair', expected)
    if (row.stdout) field('Console', row.stdout, 'wide')
  } else field('Expected', expected)
  body.append(tabs, fields)
  if (literal || row.inputs?.payload) {
    const current = tabs.querySelector<HTMLElement>('[aria-pressed=true]')
    if (current)
      tabs.scrollLeft =
        current.getBoundingClientRect().left -
        tabs.getBoundingClientRect().left -
        (tabs.clientWidth - current.offsetWidth) / 2
  }
  if ('passed' in row && row.inputs?.payload && row.unchanged === true)
    body.append(el('small', 'payload-ok', 'Input unchanged'))
  if (!problem.retry && 'passed' in row && !row.passed && problem.returnRules?.[0]) {
    const reminder = el('p', 'reason')
    reminder.append(el('strong', '', 'Return rule · '), problem.returnRules[0].rule)
    body.append(reminder)
  }
  if (
    !problem.retry &&
    'passed' in row &&
    !row.passed &&
    Array.isArray(row.value) &&
    row.value.every((v) => typeof v === 'number') &&
    row.nums
  ) {
    const [a, b] = row.value as number[]
    const invalid = [a, b].some((i) => i < 0 || i >= row.nums!.length)
    let why
    if (a === b) why = 'Both indices are ' + a + '. Choose two different positions.'
    else if (invalid)
      why =
        'Return positions from 0 to ' +
        (row.nums.length - 1) +
        '. Check whether you returned values instead.'
    else
      why =
        'nums[' +
        a +
        '] + nums[' +
        b +
        '] gives ' +
        (row.nums[a] + row.nums[b]) +
        '. The target is ' +
        row.target +
        '.'
    body.append(el('p', 'reason', why))
  }
}
