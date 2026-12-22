import './memory.css'
import { el, button, modal, toast } from '../components/ui'
import { request, type Problem } from '../components/practice'
import { dateLabel } from '../components/lesson'

type Entry = {
  id: string
  category: string
  scope: string
  label: string
  note: string
  source: string
  revision: number
  updated: string
  evidence: string
}
type Catalog = { version: string; items: Entry[] }
type Context = { scope: string; title: string; source?: string; question?: string }
type Options = Record<string, string>
const methods: Options = {
  example: 'Tiny example',
  trace: 'Before & after',
  question: 'Guiding question',
  analogy: 'Analogy',
  direct: 'Direct answer',
}
const prefs: Record<string, Options> = {
  tone: {
    '': 'Prometheus',
    warm: 'Encouraging',
    playful: 'Playful',
    savage: 'Savage rival',
    direct: 'Candid',
    calm: 'Calm & serious',
  },
  profanity: { '': 'When it fits', clean: 'Keep it clean' },
  slang: { '': 'Conversational', plain: 'No slang' },
  length: { '': 'Adaptive', short: 'Short', deep: 'Detailed' },
  method: { '': 'Use feedback', ...methods },
  language: { '': 'Match my message', en: 'English', es: 'Español', mixed: 'Spanglish' },
}
const fields: Options = {
  tone: 'Voice',
  profanity: 'Swearing',
  slang: 'Slang',
  length: 'Depth',
  method: 'Teach with',
  language: 'Auto language',
  goal: 'Study goal',
  coding: 'Coding preference',
  note: 'Note',
  feedback: 'Teaching feedback',
}
// Store these together in one voice record. Changing one preference must
// keep the other two, whether it was changed here or directly from chat.
const voiceFields = ['tone', 'profanity', 'slang']
const storageKey = (field: string) => (voiceFields.includes(field) ? 'tone' : field)
function selected(field: string, item?: Entry) {
  if (!item) return ''
  if (item.category !== 'tone') return item.note
  return item.note.split('+').find((value) => Object.hasOwn(prefs[field], value)) || ''
}
function updated(field: string, value: string, prior?: Entry) {
  if (storageKey(field) !== 'tone') return value
  return voiceFields.map((key) => (key === field ? value : selected(key, prior))).filter(Boolean).join('+')
}
function choice(name: string, options: Options, value: string) {
  const field = el('label', 'memoryField', name)
  const select = el('select')
  for (const [key, label] of Object.entries(options)) select.add(new Option(label, key))
  select.value = value
  field.append(select)
  return { field, select }
}
const error = (e: unknown) => (e instanceof Error ? e.message : 'Memory unavailable. Reopen Practice.')
const clean = (v: string) =>
  v
    .trim()
    .replace(/[.!?]+$/, '')
    .toLowerCase()
const shortcuts: [RegExp, string, string][] = [
  [/^(?:always speak to me in spanish|háblame siempre en español|siempre en español)$/, 'language', 'es'],
  [/^(?:always (?:use|speak to me in) english|háblame siempre en inglés)$/, 'language', 'en'],
  [
    /^(?:always (?:be brief|keep (?:it|answers) short)|from now on,? (?:give me shorter answers|keep it short)|siempre responde breve)$/,
    'length',
    'short',
  ],
  [
    /^(?:from now on,? (?:give me|use) tiny examples first|always start with a tiny example|siempre empieza con un ejemplo)$/,
    'method',
    'example',
  ],
  [/^(?:no more jokes|from now on,? be serious|sin bromas de ahora en adelante)$/, 'tone', 'calm'],
  [/^(?:pause (?:your )?memory|pausa tu memoria)$/, 'pause', 'paused'],
  [/^(?:resume (?:your )?memory|reactiva tu memoria)$/, 'pause', ''],
]
// A request for this one answer should still reach the tutor. Only
// explicit standing instructions, in the learner's own input, persist.
const voiceChoices: [RegExp, string, string][] = [
  [/^(?:be (?:more )?(?:savage|sarcastic)|sé (?:más )?(?:sarcástico|salvaje))$/, 'tone', 'savage'],
  [/^(?:be (?:more )?playful|sé (?:más )?bromista)$/, 'tone', 'playful'],
  [/^(?:be serious|no jokes|sé serio|sin bromas)$/, 'tone', 'calm'],
  [/^(?:use your (?:default|normal) voice|usa tu tono normal)$/, 'tone', ''],
  [
    /^(?:keep it clean|no (?:swearing|profanity)|don['’]t swear|sin (?:groserías|malas palabras)|no digas groserías)$/,
    'profanity',
    'clean',
  ],
  [/^(?:you can swear|swearing is fine|puedes decir groserías)$/, 'profanity', ''],
  [/^(?:no slang|avoid slang|sin jerga|no uses jerga)$/, 'slang', 'plain'],
  [/^(?:you can use slang|slang is fine|puedes usar jerga)$/, 'slang', ''],
]
function voiceIntent(text: string) {
  const persistent = text
    .replace(/^(?:from now on|always|de ahora en adelante|a partir de ahora|siempre),? /, '')
    .replace(/,? (?:from now on|de ahora en adelante|a partir de ahora|siempre)$/, '')
    .replace(/^no more (swearing|profanity|slang)$/, 'no $1')
  if (persistent === text) return
  return voiceChoices.find(([rule]) => rule.test(persistent))
}

export function memoryTools(
  problem: () => Problem,
  general: () => boolean,
  ready: () => boolean,
  hide: () => void,
) {
  function current(): Context {
    const p = problem()
    if (general() || p.variant === 'discussion') return { scope: 'general', title: 'General chat' }
    return { scope: p.id, title: p.title + ' · ' + p.variant }
  }
  const buttonOpen = button('Memory', () => void open(current()), 'small')
  buttonOpen.id = 'chatMemory'
  function available() {
    return ready() && !problem().retry && !document.body.classList.contains('retry-elsewhere')
  }
  async function open(ctx: Context, draft?: string) {
    if (!available()) return toast('Finish the current response before opening memory.')
    hide()
    const panel = el('div', 'memoryPanel')
    const status = el('div', 'memoryStatus', 'Checking saved preferences…')
    status.setAttribute('role', 'status')
    const area = el('div')
    panel.append(status, area)
    const d = modal('Prometheus memory', panel)
    const live = () => available() && d.open && panel.isConnected
    let data: Catalog,
      busy = false
    try {
      data = await request<Catalog>('/memory')
    } catch (e) {
      status.textContent = error(e)
      return
    }
    if (!live()) return
    status.textContent = ''
    function get(cat: string) {
      return data.items.find((r) => r.category === cat)
    }
    function feedback(source?: string) {
      return data.items.find((r) => r.category === 'feedback' && r.source === source)
    }
    let editing: Entry | undefined
    let audience = 'local'
    let fromCommand = draft !== undefined
    async function save(payload: object, message: string, reset = false) {
      if (!live() || busy) return
      area.inert = busy = true
      status.textContent = 'Saving…'
      try {
        data = await request<Catalog>('/memory', { version: data.version, ...payload })
        if (!live()) return
        status.textContent = message
        if (reset) {
          draft = undefined
          audience = 'local'
          editing = undefined
          fromCommand = false
        }
        draw()
      } catch (e) {
        status.textContent = error(e)
      } finally {
        area.inert = busy = false
      }
    }
    function forget(r: Entry) {
      return save(
        { action: 'forget', id: r.id },
        'Forgotten. Earlier chats and backups are unchanged.',
        editing?.id === r.id,
      )
    }
    function profile(field: string, value: string) {
      const category = storageKey(field)
      const previous = get(category)
      const note = updated(field, value, previous)
      if (!note && previous) void forget(previous)
      if (note) void save({ action: 'save', category, note }, 'Preference saved for future chats.')
    }
    function draw() {
      area.replaceChildren()
      const pause = get('pause')
      const top = el('div', 'memoryHead')
      const toggle = button(
        pause ? 'Resume' : 'Pause',
        () => profile('pause', pause ? '' : 'paused'),
        'small',
      )
      toggle.id = 'memoryPause'
      top.append(el('strong', '', pause ? 'Recall paused' : 'Across conversations'), toggle)
      area.append(
        top,
        el(
          'p',
          'memoryHelp',
          'Local to Practice. Pause skips these notes and preferences. Your current chat and Review history still work.',
        ),
      )
      const form = el('div', 'memoryPrefs')
      for (const [category, options] of Object.entries(prefs)) {
        const existing = get(storageKey(category))
        const current = selected(category, existing)
        const { field, select } = choice(fields[category], options, current)
        select.id = 'memory-' + category
        select.onchange = () => {
          const value = select.value
          select.value = current
          profile(category, value)
        }
        if (existing && current)
          field.append(
            el(
              'small',
              '',
              dateLabel(existing.updated) + ' · ' + (existing.source === 'chat' ? 'Chat' : 'You'),
            ),
          )
        form.append(field)
      }
      area.append(form)
      const attachment = ctx.source
      let feedbackVisible = !!attachment
      function feedbackForm(source: string, title: string, scope: string) {
        const existing = feedback(source)
        const div = el('section', 'memoryCard')
        const [m, s] = (existing?.note || 'example/helped').split('/')
        const { field, select } = choice('How did this explanation work?', methods, m)
        select.id = 'memoryTechnique'
        const actions = el('div', 'memoryActions')
        for (const [key, label] of [
          ['helped', 'It helped'],
          ['confused', 'Still confused'],
        ]) {
          const b = button(
            label,
            () =>
              void save(
                { action: 'save', category: 'feedback', scope, source, note: select.value + '/' + key },
                'Feedback saved for ' + title + '.',
              ),
            'small',
          )
          b.id = 'memory-' + key
          b.setAttribute('aria-pressed', String(!!existing && s === key))
          actions.append(b)
        }
        div.append(
          el('strong', '', title),
          field,
          actions,
          el(
            'p',
            'memoryHelp',
            'Choose the method you just tried. With “Use feedback”, your latest rating here guides the next explanation. This never awards a pass.',
          ),
        )
        return div
      }
      if (attachment) area.prepend(feedbackForm(attachment, ctx.title, ctx.scope))
      const notes = el('section', 'memoryCard')
      area.append(notes)
      function editor(row?: Entry) {
        notes.replaceChildren()
        const options: Options = { local: row ? row.label : ctx.title }
        if (!attachment && !row)
          Object.assign(options, {
            global: 'Across chats',
            goal: 'Study goal · all chats',
            coding: 'Coding style · Python',
          })
        const { field, select } = choice(row ? 'Correct note' : 'Remember in', options, audience)
        select.onchange = () => {
          audience = select.value
        }
        select.id = 'memoryAudience'
        select.disabled = Object.keys(options).length === 1
        const input = el('textarea')
        input.id = 'memoryNote'
        input.rows = 2
        input.maxLength = 240
        input.placeholder = 'I mix up indices and values. Ask me what I need to return.'
        input.ariaLabel = 'A short personal note'
        input.value = draft ?? row?.note ?? ''
        input.oninput = () => {
          draft = input.value
        }
        const counter = el('small', 'memoryCount')
        const count = () => {
          counter.textContent = input.value.length + ' / 240'
        }
        input.addEventListener('input', count)
        count()
        const add = button(
          row ? 'Save correction' : 'Save note',
          () => {
            const local = select.value === 'local'
            const category = local || select.value === 'global' ? 'note' : select.value
            void save(
              {
                action: 'save',
                id: row?.id,
                category: row?.category || category,
                scope: row?.scope || (local ? ctx.scope : '*'),
                note: input.value,
                source: row?.source || attachment || (fromCommand ? 'chat' : 'manual'),
              },
              'Note saved.',
              true,
            )
          },
          'small',
        )
        add.id = 'memorySave'
        const actions = el('div', 'memoryActions')
        actions.append(add)
        if (row)
          actions.append(
            button(
              'Cancel',
              () => {
                draft = undefined
                editing = undefined
                editor()
              },
              'small',
            ),
          )
        if (attachment && ctx.question && !row) {
          const load = button(
            'Use my question',
            () => {
              if (input.value.trim()) {
                status.textContent = 'Clear your draft before inserting the question.'
                return
              }
              const compact = ctx.question!.replace(/\s+/g, ' ').trim()
              if (compact.length > 240) {
                status.textContent = 'Summarize this question in 240 characters or fewer.'
                return
              }
              input.value = draft = compact
              count()
              input.focus()
              status.textContent = 'Check the text and select Save note to keep it.'
            },
            'small',
          )
          load.id = 'memoryQuote'
          actions.append(load)
        }
        actions.append(counter)
        notes.append(
          field,
          input,
          actions,
          el(
            'p',
            'memoryHelp',
            'Only save details you want used. Up to two matching notes reach the local tutor. Notes travel with your backups. Keep personal secrets out.',
          ),
        )
        if (row) {
          input.focus()
          input.scrollIntoView({ block: 'nearest' })
        }
      }
      editor(editing)
      const items = data.items.filter((r) => !Object.hasOwn(prefs, r.category) && r.category !== 'pause')
      if (items.length) area.append(el('h3', '', 'Notes & feedback · ' + items.length))
      for (const item of items) {
        const card = el('section', 'memoryCard memoryEntry')
        const [m, s] = item.note.split('/')
        const teaching = item.category === 'feedback'
        card.append(
          el('small', '', fields[item.category] + ' · ' + item.label),
          el(
            'p',
            '',
            teaching ? methods[m] + ' · ' + (s === 'helped' ? 'Helped' : 'Still confused') : item.note,
          ),
          el(
            'small',
            '',
            dateLabel(item.updated) + ' · ' + (item.evidence || (item.source === 'chat' ? 'Chat' : 'You')),
          ),
        )
        const actions = el('div', 'memoryActions')
        actions.append(
          button(
            'Edit',
            () => {
              if (!teaching) {
                if (draft?.trim()) {
                  status.textContent = 'Save or clear your note before editing another one.'
                  return
                }
                editing = item
                audience = 'local'
                draft = undefined
                editor(item)
                return
              }
              const form = feedbackForm(item.source, item.label, item.scope)
              if (feedbackVisible) area.firstElementChild?.remove()
              feedbackVisible = true
              area.prepend(form)
              form.querySelector('select')!.focus()
            },
            'small',
          ),
          button('Forget', () => void forget(item), 'small'),
        )
        card.append(actions)
        area.append(card)
      }
    }
    draw()
  }
  function attach(row: HTMLElement, source: string, scope: string | null, title: string) {
    const b = button(
      '',
      () => {
        const prior = row.previousElementSibling
        const question = prior?.matches('[data-role=user]')
          ? prior.querySelector('.chat-message-body')?.textContent || undefined
          : undefined
        void open({ scope: scope || 'general', source, title, question })
      },
      'icon memoryPin',
      'star',
    )
    b.title = b.ariaLabel = 'Remember a note or rate this explanation'
    row.querySelector('.chat-meta')?.append(b)
  }
  function intent(message: string) {
    const text = clean(message)
    if (
      /^(?:show (?:me )?(?:my |your )?memory|what do you remember about me|qué recuerdas de mí|muestra mi memoria)$/.test(
        text,
      )
    ) {
      void open(current())
      return true
    }
    const match = message.trim().match(/^(?:remember that |remember: *|recuerda que |recuerda: *)(.+)$/i)
    if (match) {
      if (match[1].length > 240) {
        toast('Shorten your memory note to 240 characters.')
        return 'hold'
      }
      void open(current(), match[1])
      return true
    }
    const option = shortcuts.find(([rule]) => rule.test(text)) ?? voiceIntent(text)
    if (!option) return false
    const [, field, value] = option
    const category = storageKey(field)
    void request<Catalog>('/memory')
      .then(async (data) => {
        if (!available()) throw Error('Finish the current reply before adjusting memory.')
        const prior = data.items.find((r) => r.category === category)
        const note = updated(field, value, prior)
        if (!note && !prior)
          return toast(category === 'pause' ? 'Recall is already active.' : 'Already using this default.')
        const changes = note
          ? { action: 'save', category, note, source: 'chat' }
          : { action: 'forget', id: prior!.id }
        await request('/memory', { version: data.version, ...changes })
        toast(
          category === 'tone'
            ? fields[field] + ' · ' + prefs[field][value] + ' · Saved across chats'
            : 'Memory updated · Open the chat context to review it.',
        )
      })
      .catch((e) => toast(error(e)))
    return true
  }
  return { buttonOpen, attach, intent }
}
