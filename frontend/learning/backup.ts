import './backup.css'
import { request, type Problem, type Summary, formatName } from '../components/practice'
import { button, el, get, modal, pressed } from '../components/ui'
import { codeBox, dateLabel } from '../components/lesson'

type Receipt = {
  source: 'junli' | 'practice' | 'checkpoint'
  added: number
  updated: number
  removed: number
  duplicates: number
  conflicts: number
  skipped: number
  unresolved: number
  counts: Record<string, number>
  details: string[]
  preview: string
  checkpoint: string
}
type Source = { mode: 'merge' | 'replace'; checkpoint?: string; payload?: string }
type Status = {
  checkpoints: { id: string; createdAt: string }[]
  conflicts: { table: string; reason: string; createdAt: string }[]
  records: number
}
type Item = {
  id: string
  problemId: string
  kind: string
  createdAt: string
  source: string
  label: string
  status: string
  detail: string
  hasCode: boolean
}
type Hooks = {
  flush: () => Promise<void>
  assisted: () => void
  visit: (id: string) => void
  changed: () => void
}

function select(label: string, values: string[][]) {
  const s = el('select')
  s.ariaLabel = label
  for (const [v, t] of values) s.add(new Option(t, v))
  return s
}

export function backups(p: Problem, hooks: Hooks, archive = false) {
  const wrap = el('section', 'backup')
  const bar = el('div', 'row filters')
  const info = el('p', 'backup-status')
  info.role = 'status'
  const content = el('div', 'backup-content')
  wrap.append(bar, info, content)
  const dialog = modal('Study data', wrap)
  let saving = false
  const alive = () => wrap.isConnected && dialog.open
  async function run(msg: string, work: () => Promise<void>, commit = false) {
    if (saving || !alive()) return
    saving = true
    bar.inert = content.inert = true
    info.textContent = msg
    info.classList.remove('failed')
    // A restore is atomic. Keep the result visible until the user can resume.
    const close = get<HTMLButtonElement>('close')
    const guard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    if (commit) {
      close.disabled = true
      dialog.addEventListener('keydown', guard, true)
    }
    try {
      await hooks.flush()
      if (!alive()) return
      await work()
    } catch (err) {
      info.textContent = err instanceof Error ? err.message : 'Unable to transfer data.'
      info.classList.add('failed')
    } finally {
      if (commit) {
        close.disabled = false
        dialog.removeEventListener('keydown', guard, true)
      }
      saving = false
      bar.inert = content.inert = false
    }
  }
  function archiveList(items: Item[], problems: Summary[]) {
    const index = new Map(problems.map((q) => [q.id, q]))
    const search = el('input')
    search.type = 'search'
    search.placeholder = 'Search by problem, week or solution name'
    search.ariaLabel = 'Search Jun Li records'
    const scope = select('Which problems', [
      ['here', 'This problem'],
      ['all', 'All problems'],
      ['conflict', 'Conflicts'],
      ['unresolved', 'Unresolved'],
    ])
    const types = select('Record type', [
      ['all', 'Every record'],
      ['solution', 'Solutions'],
      ['draft', 'Drafts'],
      ['note', 'Notes'],
      ['attempt', 'Attempts'],
      ['rating', 'Ratings'],
      ['flag', 'Flags'],
      ['review', 'Reviews'],
    ])
    scope.value = archive ? 'here' : 'all'
    const filters = el('div', 'backup-filters')
    filters.append(scope, types)
    const list = el('div', 'backup-rows')
    const title = (x: Item) => {
      const q = index.get(x.problemId)
      const series = q?.group.match(/^([WS])(\d)-/)
      const group = series ? (series[1] === 'W' ? 'Week ' : 'Set ') + series[2] + ' · ' : ''
      return q
        ? group +
            q.group +
            ' · ' +
            formatName(q) +
            ' · ' +
            (q.variant === 'classic' ? '#' + q.number + ' ' : '') +
            q.title
        : x.source + ' · Unresolved'
    }
    function display() {
      list.replaceChildren()
      const results = items.filter(
        (x) =>
          (scope.value === 'all' ||
            (scope.value === 'here' ? x.problemId === p.id : x.status === scope.value)) &&
          (types.value === 'all' || x.kind === types.value) &&
          (title(x) + ' ' + x.label + ' ' + x.source)
            .toLowerCase()
            .includes(search.value.toLowerCase().trim()),
      )
      info.textContent =
        results.length +
        ' of ' +
        items.length +
        ' imported records. Previous results do not award a Practice pass.'
      let count = 0
      function more() {
        const batch = results.slice(count, count + 20)
        for (const item of batch) {
          const row = el('section', 'backup-item')
          row.append(
            el('small', '', title(item)),
            el('strong', '', item.label || item.kind),
            el('p', '', item.detail),
          )
          if (item.createdAt) row.append(el('small', 'muted', dateLabel(item.createdAt)))
          if (item.status === 'conflict') row.append(el('small', 'conflict', 'Kept separately'))
          if (item.problemId && item.problemId !== p.id && index.has(item.problemId)) {
            row.append(
              button(
                'Open problem',
                () => {
                  dialog.close()
                  hooks.visit(item.problemId)
                },
                'outline',
              ),
            )
          } else if (item.hasCode || item.kind === 'note') {
            const base = '/transfer/archive/' + encodeURIComponent(item.id)
            const snapshot = { problemId: p.id, attemptId: p.attemptId, revision: p.draft.revision }
            const open = button(
              item.hasCode ? 'Show code · Assisted' : 'Read note · Assisted',
              () =>
                run('Opening saved work…', async () => {
                  const entry = await request<Item & { code: string }>(base, snapshot)
                  hooks.assisted()
                  if (!alive()) return
                  open.remove()
                  info.textContent = 'This attempt now records assistance. Your draft is unchanged.'
                  if (entry.kind === 'note') row.append(el('p', 'backup-note', entry.detail))
                  if (entry.hasCode) {
                    row.append(codeBox(entry.code))
                    if (entry.problemId === p.id)
                      row.append(
                        button(
                          'Save current draft to History and use this code',
                          () =>
                            run(
                              'Saving your draft…',
                              async () => {
                                await request(base + '/restore', snapshot)
                                hooks.changed()
                              },
                              true,
                            ),
                          'outline',
                        ),
                      )
                  }
                }),
              'outline',
            )
            row.append(open)
          }
          list.append(row)
        }
        count += batch.length
        if (count < results.length) {
          const next = button(
            'Show more',
            () => {
              next.remove()
              more()
            },
            'outline',
          )
          list.append(next)
        }
      }
      more()
      if (!results.length)
        list.append(
          el(
            'p',
            'muted',
            items.length
              ? 'No records match these filters.'
              : 'Choose Transfer and select a Jun Li JSON backup to bring over your history.',
          ),
        )
    }
    search.oninput = scope.onchange = types.onchange = display
    content.replaceChildren(search, filters, list)
    display()
  }
  function report(source: Source, r: Receipt) {
    info.textContent =
      (r.source === 'junli' ? 'Jun Li' : r.source === 'checkpoint' ? 'Recovery point' : 'Practice backup') +
      ' · Preview only. No changes yet.'
    const stats = el('div', 'backup-stats')
    for (const k of [
      'added',
      'updated',
      'duplicates',
      'conflicts',
      'removed',
      'unresolved',
      'skipped',
    ] as const) {
      if (!r[k] && !['added', 'duplicates', 'conflicts'].includes(k)) continue
      const tile = el('div')
      tile.append(el('b', '', String(r[k])), el('small', '', k))
      stats.append(tile)
    }
    const names = Object.entries(r.counts)
      .filter(([, v]) => v)
      .map(([k, v]) => k.replaceAll('_', ' ') + ' ' + v)
    const details = el('details', 'learn-why')
    const list = el('ul')
    for (const msg of r.details) list.append(el('li', '', msg))
    details.append(el('summary', '', 'Inspect changes'), list)
    const replacing = source.mode === 'replace'
    const reminder = el(
      'p',
      '',
      replacing
        ? 'This replaces all current study records and conversations. A recovery point will be saved first.'
        : 'Keep existing work. Conflicts stay separate. A recovery point is created before merging.',
    )
    const apply = button(
      replacing ? 'Replace all study data' : 'Merge records',
      () =>
        run(
          'Saving a recovery point and applying changes…',
          async () => {
            const result = await request<Receipt>('/transfer/apply', { ...source, preview: r.preview })
            try {
              sessionStorage.setItem(
                'practice.transfer',
                result.source +
                  ' · ' +
                  result.added +
                  ' added · ' +
                  result.updated +
                  ' updated · ' +
                  result.conflicts +
                  ' conflicts. Recovery point saved.',
              )
            } catch {}
            hooks.changed()
          },
          true,
        ),
      replacing ? 'outline danger' : 'primary',
    )
    apply.id = 'applyTransfer'
    const actions = el('div', 'row')
    actions.append(
      apply,
      button('Back', () => show(replacing ? 'Recovery' : 'Transfer'), 'outline'),
    )
    content.replaceChildren(stats, el('p', 'muted', names.join(' · ')), reminder, actions)
    if (r.details.length) content.append(details)
    dialog.scrollTop = 0
  }
  async function preview(source: Source) {
    const result = await request<Receipt>('/transfer/preview', source)
    if (alive()) report(source, result)
  }
  function home() {
    const choose = el('input')
    choose.id = 'backupFile'
    choose.ariaLabel = 'Choose a JSON study backup'
    choose.type = 'file'
    choose.accept = '.json,application/json'
    const mode = select('Transfer type', [
      ['merge', 'Merge with my work'],
      ['replace', 'Replace from Practice backup'],
    ])
    const inspect = button(
      'Preview',
      () =>
        run('Checking the file and matching records…', async () => {
          const file = choose.files?.[0]
          if (!file) throw Error('Select a JSON file first.')
          if (file.size > 128 * 1024 * 1024) throw Error('Choose a file under 128 MiB.')
          await preview({
            payload: await file.text(),
            mode: mode.value === 'replace' ? 'replace' : 'merge',
          })
        }),
      'primary',
    )
    inspect.id = 'previewTransfer'
    const save = button(
      'Download backup',
      () =>
        run('Preparing a private backup…', async () => {
          const { payload } = await request<{ payload: string }>('/transfer/export', {})
          if (!alive()) return
          const a = el('a')
          a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
          a.download = 'prometheus-practice-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
          info.textContent = 'Download requested. Check your downloads and keep the file private.'
        }),
      'outline',
      'download',
    )
    save.id = 'exportBackup'
    const line = el('div', 'row')
    line.append(mode, inspect)
    content.replaceChildren(
      el('h3', '', 'Portable backup'),
      el('p', 'muted', 'Save study progress, code, chat and learning history as a private JSON file.'),
      save,
      el('hr'),
      el('h3', '', 'Import progress'),
      el(
        'p',
        'muted',
        'Choose a Jun Li or Practice backup. Preview changes before applying them. Jun Li always merges.',
      ),
      choose,
      line,
    )
  }
  function recovery(data: Status) {
    content.replaceChildren(
      el(
        'p',
        'muted',
        'Restore an earlier local study snapshot. Each restore also saves your current work.',
      ),
    )
    for (const c of data.checkpoints) {
      const b = button(
        'Preview restore',
        () => run('Checking restore point…', () => preview({ mode: 'replace', checkpoint: c.id })),
        'outline',
      )
      const row = el('div', 'backup-item')
      row.append(el('strong', '', 'Before transfer · ' + new Date(c.createdAt).toLocaleString()), b)
      content.append(row)
    }
    if (!data.checkpoints.length)
      content.append(el('p', 'muted', 'Recovery points appear here after your first transfer.'))
    if (data.conflicts.length) {
      content.append(
        el('h3', '', 'Recent conflicts'),
        el(
          'p',
          'muted',
          'Retained versions are included in your export. Conflicting code can also appear under Saved solutions.',
        ),
      )
      for (const c of data.conflicts) content.append(el('p', '', c.table + ' · ' + c.reason))
    }
  }
  function show(tab: string) {
    if (saving) return
    for (const b of bar.querySelectorAll('button')) pressed(b, b.textContent === tab)
    info.textContent = ''
    content.replaceChildren()
    if (tab === 'Transfer') return home()
    run('Reading study records…', async () => {
      if (tab === 'Recovery') {
        const data = await request<Status>('/transfer')
        if (alive()) {
          info.textContent = ''
          recovery(data)
        }
      } else {
        const [records, problems] = await Promise.all([
          request<{ items: Item[] }>('/transfer/archive'),
          request<{ items: Summary[] }>('/problems'),
        ])
        if (alive()) archiveList(records.items, problems.items)
      }
    })
  }
  for (const tab of ['Transfer', 'Jun Li history', 'Recovery'])
    bar.append(button(tab, () => show(tab), 'small'))
  show(archive ? 'Jun Li history' : 'Transfer')
}
