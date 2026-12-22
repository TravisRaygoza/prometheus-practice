import { button, el, modal, toast } from '../../components/ui'

export type Reference = {
  title: string
  code: string
  saved?: boolean
  archiveId?: string
  starter?: string
  problemId?: string
  turnId?: string
}

export type GhostRequest = {
  question: string
  scope: {
    level: string
    kind: 'saved' | 'proposal' | 'catalog'
    fingerprint: string
    turnId?: string
    archiveId?: string
  }
  current: () => boolean
}

function family(code: string) {
  const hints = new Set<string>()
  if (/\.popleft\s*\(/.test(code)) hints.add('queue')
  if (/\b(?:dfs|recurse)\s*\(/i.test(code)) hints.add('DFS')
  if (/\bstack\s*\.pop\s*\(/.test(code)) hints.add('stack')
  if (/\bheap(?:ify|push|pop)\s*\(/.test(code)) hints.add('heap')
  if (/\b(?:low|hi|mid)\b/.test(code) && /\/\/\s*2/.test(code)) hints.add('binary search')
  return hints
}

export function openAdaptation(options: {
  choices: Reference[]
  selected: number
  level: string
  draft: string
  current: () => boolean
  fit: (ref: Reference) => number
  pick: (index: number) => void
  ask: (request: GhostRequest) => void
}) {
  const { choices, selected, level, draft, current, fit, pick, ask } = options
  const active = choices[selected]
  const root = el('section', 'adaptGhost')
  const dialog = modal('Adapt Ghost Code', root)
  const caption = el('p', '', level + ' · ' + active.title)
  const input = el('textarea')
  input.id = 'ghostApproach'
  input.maxLength = 500
  input.rows = 2
  input.placeholder = 'Describe a different approach, or leave blank to use my draft.'
  const label = el('label', '', 'What should change?')
  label.htmlFor = input.id
  const alternatives = el('div', 'guideChoices')
  const local = el('strong', '', 'Other tested solutions')
  const explain = el(
    'small',
    '',
    'Local matches count completed lines beyond the starter. They don’t grade your code.',
  )
  const draftHints = family(draft)
  const ranked = choices
    .map((ref, index) => {
      if (ref.saved || ref.turnId || index === selected) return undefined
      const hints = family(ref.code)
      const overlap = [...hints].some((h) => draftHints.has(h))
      return { index, ref, score: fit(ref), overlap, hints: [...hints] }
    })
    .filter((x) => x !== undefined)
  function update() {
    alternatives.replaceChildren()
    const words = input.value
      .toLowerCase()
      .split(/[^\p{L}\d]+/u)
      .filter((word) => word.length >= 3)
      .map((w) => (w === 'bfs' || w === 'deque' ? 'queue' : w))
    const relevance = (item: (typeof ranked)[number]) =>
      words.filter((w) => (item.ref.title + ' ' + item.hints.join(' ')).toLowerCase().includes(w)).length
    const sorted = ranked
      .slice()
      .sort(
        (a, b) => relevance(b) - relevance(a) || Number(b.overlap) - Number(a.overlap) || b.score - a.score,
      )
    for (const item of sorted.slice(0, 3)) {
      const b = button(
        '',
        () => {
          dialog.close()
          if (current()) pick(item.index)
          else toast('The current guide has changed. Reopen Adapt.')
        },
        'small',
      )
      const tags = [...item.hints]
      if (item.score > 0) tags.push(item.score === 1 ? '1 line matches' : item.score + ' lines match')
      b.append(el('span', '', item.ref.title))
      if (tags.length) b.append(el('small', '', tags.join(' · ')))
      alternatives.append(b)
    }
  }
  const status = el(
    'p',
    'guideDisclosure',
    'Prometheus will read this draft and up to 1,200 characters of the selected guide. The proposed code stays folded in chat until you choose how to use it.',
  )
  status.role = 'status'
  const run = button(
    'Ask Prometheus',
    async () => {
      if (!current()) return dialog.close()
      run.disabled = true
      const approach = input.value.trim()
      try {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(active.code))
        if (!dialog.open || !root.isConnected || !current()) return
        const fingerprint = Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join(
          '',
        )
        dialog.close()
        ask({
          question:
            approach || 'Adapt the guide to my approach and variable names. Preserve my working steps.',
          scope: {
            kind: active.turnId ? 'proposal' : active.saved ? 'saved' : 'catalog',
            level,
            fingerprint,
            turnId: active.turnId,
            archiveId: active.archiveId,
          },
          current,
        })
      } catch {
        status.textContent = 'I couldn’t prepare this guide. Try another reference or keep writing.'
        run.disabled = false
      }
    },
    'primary',
    'star',
  )
  run.id = 'requestGhost'
  input.oninput = update
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      run.click()
    }
  }
  root.append(caption, label, input)
  if (ranked.length) {
    update()
    root.append(local, alternatives)
    if (ranked.some((c) => c.score > 0)) root.append(explain)
  }
  const actions = el('div', 'row')
  actions.append(
    button('Keep this guide', () => dialog.close(), 'outline'),
    el('div', 'spacer'),
    run,
  )
  root.append(status, actions)
  input.focus()
}
