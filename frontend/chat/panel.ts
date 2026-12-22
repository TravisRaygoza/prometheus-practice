import './panel.css'
import { memoryTools } from './memory'
import type { GhostRequest } from '../editor/ghost/adapt'
import { mentorTools, type Coaching } from './mentor'
import { companion, type Reaction } from '../companion/companion'
import { request, formatName as variant, type Problem } from '../components/practice'
import { button, el, icon, modal, pressed, toast } from '../components/ui'
import { dateLabel, displayValue } from '../components/lesson'
import { composer } from './composer'
import { replyTyping } from './typing'
import { messageRow, render, type Thread, type Language, type Message } from './messages'

type Context = { problem: Problem; selection: string; caseId?: string; caseNumber?: number }
type Catalog = { available: boolean; model: string; threads: Thread[]; active: string }
type Job = {
  reactions?: Reaction[]
  id: string
  threadId: string
  status: 'running' | 'completed' | 'cancelled' | 'failed' | 'stale'
  text: string
  error: string
  model: string
}
type Rehearsal = { id: string; title: string; revision: number; stage: string; back: () => void }
type Reply = {
  thread: string
  problem?: Problem
  generation: number
  job?: string
  row: HTMLElement
  bubble: HTMLElement
  preview: string
  revision?: number
  guide?: () => boolean
}

function foldGuide(row: HTMLElement) {
  const body = row.querySelector<HTMLElement>('.chat-message-body')
  if (!body?.querySelector('pre')) return
  const details = el('details', 'ghostDraft')
  details.append(el('summary', '', 'Full AI proposal · untested'), ...Array.from(body.childNodes))
  body.append(details)
}
const detailsPath = (id: string) => '/chat/threads/' + encodeURIComponent(id)
const jobPath = (id: string) => '/chat/jobs/' + encodeURIComponent(id)
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Could not reach Prometheus.')
const name = (p: Problem) => (p.variant === 'classic' ? '#' + p.number + ' ' : '') + p.title
function command(id: string, title: string, svg: string, click: () => void) {
  const b = button('', click, 'icon', svg)
  b.id = id
  b.title = b.ariaLabel = title
  return b
}

export function mountChat(
  parent: HTMLElement,
  context: () => Context,
  flush: () => Promise<void>,
  hide: () => void,
  onAssisted: () => void,
  coaching: Coaching,
) {
  const panel = el('div', 'chat-panel')
  parent.setAttribute('aria-label', 'Prometheus chat')
  parent.append(panel)
  const head = el('div', 'chat-heading')
  const identity = el('div', 'chat-identity')
  const status = el('small')
  status.id = 'chatStatus'
  status.setAttribute('role', 'status')
  const alien = companion(() => context().problem.retry || context().problem.variant === 'discussion')
  const badge = alien.portrait
  identity.append(el('h2', '', 'Prometheus'), status)
  const history = command('chatHistory', 'Conversation history', 'clock', () => showHistory())
  const add = button('+', () => openThread(), 'icon')
  add.id = 'chatNew'
  add.title = add.ariaLabel = 'New conversation'
  const expand = command('chatExpand', 'Expand conversation', 'expand', () => {
    const active = document.body.classList.toggle('chat-large')
    pressed(expand, active)
    expand.title = expand.ariaLabel = active ? 'Restore chat' : 'Expand conversation'
    requestAnimationFrame(reveal)
  })
  const close = command('chatClose', 'Close chat', 'x', hide)
  head.append(badge, identity, add, history, expand, close)
  let rehearsal: Rehearsal | undefined
  let previousScope = false
  const back = button(
    'Return to interview',
    () => {
      if (!active && rehearsal) {
        const { back } = rehearsal
        choose(previousScope)
        back()
      }
    },
    'small',
    'left',
  )
  back.id = 'returnInterview'
  back.hidden = true
  const bar = el('div', 'chat-bar')
  const scope = button('', () => inspect())
  scope.id = 'chatContext'
  scope.setAttribute('aria-controls', 'chatInspector')
  const inspector = el('div')
  inspector.id = 'chatInspector'
  const task = button('This problem', () => choose(false), 'small')
  task.id = 'chatProblem'
  const general = button('General', () => choose(true), 'small')
  general.id = 'chatGeneral'
  const switches = el('div', 'row')
  const memory = memoryTools(
    () => context().problem,
    () => generalChat,
    () => !!thread && !active && !switching,
    () => inspect(false),
  )
  switches.append(task, general, memory.buttonOpen)
  const info = el('div')
  inspector.append(switches, info)
  bar.append(scope, inspector, back)
  const transcript = el('div')
  transcript.id = 'chatMessages'
  transcript.role = 'log'
  transcript.ariaLabel = 'Conversation'
  transcript.tabIndex = 0
  const bottom = el('div', 'chat-bottom')
  const error = el('div')
  error.id = 'chatError'
  error.role = 'alert'
  error.hidden = true
  const attached = el('div', 'chat-attachment')
  const writer = composer(
    () => send(),
    () => stop(false),
    attach,
    persist,
  )
  const input = writer.input
  bottom.append(error, attached, writer.wrap)
  panel.append(head, bar, transcript, bottom)
  let thread: Thread | undefined, active: Reply | undefined
  let available = false,
    model = '',
    switching = true,
    generation = 0
  let selectionText = '',
    generalChat = false,
    scroll = -1,
    scrollTimer = 0
  const typing = replyTyping(() => {
    if (scroll < 0 && transcript.clientHeight) transcript.scrollTop = transcript.scrollHeight
  })
  const mentor = mentorTools(
    bar,
    coaching,
    () => context().problem,
    flush,
    () => !active && !generalChat && !switching && !context().problem.retry,
    (message) => {
      selectionText = ''
      selection()
      void send(message)
    },
    () => thread?.language === 'es',
  )
  let storageWarning = false
  const storage = (k: string) => 'practice:chat:' + thread?.id + ':' + k
  function load(k: string) {
    try {
      return localStorage.getItem(storage(k))
    } catch {
      return null
    }
  }
  function save(k: string, value: string) {
    if (!thread) return
    try {
      localStorage.setItem(storage(k), value)
    } catch {
      if (!storageWarning) toast('Chat draft cannot be saved in this browser.')
      storageWarning = true
    }
  }
  function persist() {
    save(rehearsal ? 'rehearsal:' + rehearsal.id + ':' + rehearsal.revision : 'draft', input.value)
  }
  function jump() {
    scroll = -1
    transcript.scrollTop = transcript.scrollHeight
    save('scroll', '-1')
  }
  transcript.onscroll = () => {
    if (!transcript.clientHeight || switching) return
    scroll =
      transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 28
        ? -1
        : transcript.scrollTop
    clearTimeout(scrollTimer)
    scrollTimer = window.setTimeout(() => save('scroll', String(scroll)), 120)
  }
  function reveal() {
    writer.sync()
    pressed(expand, document.body.classList.contains('chat-large'))
    transcript.scrollTop = scroll < 0 ? transcript.scrollHeight : scroll
  }
  new ResizeObserver(() => {
    if (scroll < 0 && transcript.clientHeight) transcript.scrollTop = transcript.scrollHeight
  }).observe(transcript)
  function update() {
    const busy = !!active
    mentor.refresh()
    alien.thinking(busy)
    const localName = model === 'prometheus-tutor-v1' ? 'Tutor v1' : model
    status.textContent = switching
      ? 'Connecting…'
      : busy
        ? 'Answering…'
        : available
          ? 'Local · ' + localName
          : model === 'off' ? 'AI off' : 'Offline'
    status.title = available
      ? 'Local tutor · ' + model
      : 'Local model unavailable. Your code and history are still here.'
    status.dataset.state = switching ? 'loading' : busy ? 'running' : available ? 'online' : 'offline'
    add.disabled = history.disabled = switching || busy
    back.disabled = busy
    task.disabled = general.disabled = busy
    memory.buttonOpen.disabled = busy || switching || !thread
    for (const pin of transcript.querySelectorAll<HTMLButtonElement>('.memoryPin'))
      pin.disabled = busy || switching
    writer.update(!switching && !!thread, busy)
    input.disabled = switching || !thread
    for (const quick of transcript.querySelectorAll<HTMLButtonElement>('[data-prompt]'))
      quick.disabled = busy || switching
  }
  function clearError() {
    error.hidden = true
    error.replaceChildren()
  }
  function fail(reason: string, retry?: () => void) {
    error.hidden = false
    error.replaceChildren(el('span', '', reason))
    if (retry) {
      const b = button('Retry', retry, 'small')
      b.dataset.action = 'retry'
      error.append(b)
    }
    error.append(command('chatDismiss', 'Dismiss', 'x', clearError))
  }
  function selection() {
    const length = [...context().selection].length
    writer.selection.disabled = !!rehearsal || !!active || !length || length > 2600
    writer.selection.title =
      length > 2600
        ? 'Select at most 2,600 characters.'
        : generalChat
          ? 'Paste selected lines into this message.'
          : 'Use selected lines instead of the entire draft.'
    attached.hidden = !selectionText
    if (selectionText) {
      const remove = command('chatDetach', 'Use the current draft instead', 'x', () => {
        selectionText = ''
        selection()
      })
      remove.disabled = !!active
      attached.replaceChildren(
        el('span', '', 'Selected code · ' + [...selectionText].length + ' characters'),
        remove,
      )
      attached.title = selectionText
    }
  }
  function attach() {
    const value = context().selection
    if (rehearsal || !value || [...value].length > 2600 || active) return
    if (generalChat)
      writer.replace(
        input.selectionStart,
        input.selectionEnd,
        (input.value ? '\n' : '') + '```python\n' + value + '\n```\n',
      )
    else selectionText = value
    selection()
    input.focus()
  }
  function label() {
    const p = context().problem
    mentor.clear()
    back.hidden = !rehearsal
    const title = rehearsal?.title ?? (generalChat ? 'General chat' : name(p))
    task.textContent = p.variant === 'discussion' ? 'This interview' : 'This problem'
    scope.title = generalChat ? 'No automatic editor context' : title + ' · ' + variant(p)
    scope.replaceChildren(icon(generalChat ? 'library' : 'panels'), el('span', '', title))
    if (!generalChat) scope.append(el('small', '', variant(p)))
    if (rehearsal) {
      scope.title = title
      scope.append(el('small', '', rehearsal.stage))
    }
    scope.append(icon('down'))
    pressed(task, !generalChat)
    pressed(general, generalChat && !rehearsal)
  }
  function inspect(open = inspector.hidden) {
    inspector.hidden = !open
    scope.setAttribute('aria-expanded', String(open))
    if (!open) return
    mentor.clear()
    if (rehearsal) {
      info.replaceChildren(
        el('p', '', rehearsal.title + ' · revision ' + rehearsal.revision),
        el(
          'p',
          '',
          'I use this prompt, the current interview step and excerpts of your saved answers. Feedback counts as help and carries no grade.',
        ),
      )
      return
    }
    if (generalChat) {
      info.replaceChildren(
        el(
          'p',
          '',
          'Only your general conversation is used. Use selection to paste code into your message.',
        ),
      )
      return
    }
    const p = context().problem
    if (p.variant === 'discussion') {
      const answers = JSON.parse(p.draft.code)
      const notes = el('details')
      notes.append(el('summary', '', 'Last saved notes · Revision ' + p.draft.revision))
      for (const key of ['clarification', 'policy', 'example', 'tradeoffs'])
        if (answers[key]) {
          notes.append(el('strong', '', key), el('pre', '', answers[key]))
        }
      info.replaceChildren(
        el('p', '', 'Signal interview'),
        el(
          'p',
          '',
          'I use the prompt, your current step, opened clarifications and relevant excerpts of your answers. The separate coding exercise stays out of this conversation.',
        ),
        notes,
        el('small', '', 'Feedback counts as assistance. It does not grade your interview.'),
      )
      return
    }
    const last = p.history.find(
      (s) =>
        s.attemptId === p.attemptId &&
        s.hash === p.draft.hash &&
        s.revision === p.draft.revision &&
        !s.stale &&
        s.results.length,
    )
    const code = el('details')
    const latest = el('div')
    if (last) {
      const count = last.results.filter((row) => row.passed).length
      latest.append(
        el('p', '', 'Matching ' + last.action + ' · ' + count + ' of ' + last.results.length + ' passed'),
      )
      const focus = context().caseId
      const failed = last.results.find((row) => (focus ? row.id === focus : !row.passed))
      if (failed) {
        const test = el('details')
        const { id, passed, stdout, expected, value, ...rest } = failed
        const evidence = {
          ...rest,
          expected_python: displayValue(expected, !!failed.inputs && !failed.inputs.payload),
          ...(value !== undefined ? { value_python: displayValue(value, failed.kind === 'tuple') } : {}),
        }
        test.append(
          el(
            'summary',
            '',
            focus ? 'Selected case · ' + (passed ? 'Passed' : 'Failed') : 'First failing case',
          ),
          el('pre', '', JSON.stringify(evidence, null, 2)),
        )
        latest.append(test)
      }
    } else latest.append(el('p', '', 'No matching result for this revision.'))
    code.append(
      el('summary', '', selectionText ? 'Selected lines' : 'Saved draft · Revision ' + p.draft.revision),
      el('pre', '', selectionText || p.draft.code),
    )
    info.replaceChildren(
      el('p', '', p.source.catalog + ' · ' + variant(p)),
      el(
        'p',
        '',
        'I use the problem, ' +
          (context().caseNumber ? 'case ' + context().caseNumber : 'matching test evidence') +
          ' and your ' +
          (selectionText ? 'selected lines.' : 'saved code.'),
      ),
      code,
      latest,
      el('small', '', 'Up to 3,500 draft characters or 2,600 selected. Tutor replies count as help.'),
    )
  }
  function choose(global: boolean) {
    if (active) return
    typing.finish()
    alien.reset()
    if (rehearsal) writer.set(load('draft') || '')
    rehearsal = undefined
    generalChat = global
    clearError()
    clearReplies()
    save('scope', generalChat ? 'general' : 'problem')
    selectionText = ''
    selection()
    label()
    inspect(false)
    if (transcript.querySelector('.chat-welcome')) welcome()
    input.focus()
  }
  function clearReplies() {
    transcript.querySelector('.chat-replies')?.remove()
  }
  function offerReplies(content: string) {
    // These opt-in replies only send learner text. The assistant cannot add executable controls.
    const question =
      content
        .trim()
        .split(/[.!?\n]\s+/)
        .pop() ?? ''
    if (
      !question.endsWith('?') ||
      !/^(?:Would you like|Do you want|Want (?:me|to)|Should I|Shall we|¿?(?:Quieres|Te gustaría|Te muestro))\b/i.test(
        question,
      )
    )
      return
    const spanish = thread?.language === 'es' || question.startsWith('¿')
    const choices = el('div', 'chat-replies')
    const yes = spanish ? 'Sí, por favor' : 'Yes, please'
    const no = spanish ? 'Lo intento yo' : 'I’ll try first'
    choices.append(
      button(yes, () => send(yes), 'small'),
      button(
        no,
        () => {
          clearReplies()
          hide()
        },
        'small',
      ),
    )
    transcript.append(choices)
  }
  function welcome() {
    const spanish = thread?.language === 'es'
    const intro = el('div', 'chat-welcome')
    const p = context().problem
    if (rehearsal) {
      intro.append(
        el('h3', '', rehearsal.title),
        el('p', '', spanish ? 'Revisemos tu respuesta.' : 'Ask for feedback or practice a follow-up.'),
      )
    } else if (generalChat) {
      intro.append(
        el('h3', '', spanish ? '¿Qué tienes en mente?' : 'What’s on your mind?'),
        el(
          'p',
          '',
          spanish
            ? 'Soy Prometheus. Podemos hablar de lo que sea. Y si me equivoco, me lo dices.'
            : 'I’m Prometheus. We can talk about anything. If I’m wrong, call me on it.',
        ),
      )
    } else if (p.variant === 'discussion') {
      intro.append(
        el('h3', '', spanish ? '¿Empezamos la entrevista?' : 'Ready to rehearse?'),
        el(
          'p',
          '',
          spanish
            ? 'Explica tu decisión. Puedo hacerte una pregunta sobre tu respuesta.'
            : 'Talk me through your assumptions. I can challenge one choice or review your answer.',
        ),
      )
      const b = button(
        spanish ? 'Hazme una pregunta' : 'Ask me a follow-up',
        () =>
          send(
            spanish
              ? 'Hazme una pregunta breve sobre lo que escribí.'
              : 'Ask one short interview question based on my current step and answers.',
          ),
        '',
        'right',
      )
      b.dataset.prompt = 'true'
      intro.append(b)
    } else {
      intro.append(
        el('h3', '', spanish ? '¿Por dónde empezamos?' : 'Where should we start?'),
        el(
          'p',
          '',
          spanish
            ? 'Tú propones el plan, yo busco el caso que lo rompe. Con comentarios basta.'
            : 'You bring the plan. I’ll hunt for the case that breaks it. Comments count.',
        ),
      )
      const prompts = spanish
        ? [
            ['¿Qué devuelvo?', '¿Qué debo devolver? Usa un ejemplo sin darme la solución.'],
            [
              'Revisa mi idea',
              'Revisa mi código y mis comentarios. Dame una sola pista sobre el siguiente paso.',
            ],
          ]
        : [
            [
              'What should I return?',
              'What should I return for ' + p.title + '? Use one tiny example without solving it.',
            ],
            [
              'Check my approach',
              'Check my code and comments. Give me one hint about the next step without solving it.',
            ],
          ]
      for (const [title, value] of prompts) {
        const b = button(title, () => send(value), '', 'right')
        b.dataset.prompt = 'true'
        intro.append(b)
      }
    }
    transcript.replaceChildren(intro)
  }
  async function showHistory() {
    const search = el('input')
    search.placeholder = 'Search conversation titles'
    search.ariaLabel = search.placeholder
    const list = el('div', 'chat-history', 'Opening history…')
    const dialog = modal('Conversations', search, list)
    search.focus()
    try {
      const { threads } = await request<Catalog>('/chat')
      const filter = () => {
        list.replaceChildren()
        for (const row of threads.filter((item) =>
          item.title.toLowerCase().includes(search.value.trim().toLowerCase()),
        )) {
          const b = button('', () => {
            dialog.close()
            openThread(row.id)
          })
          b.append(
            el('span', '', row.title || 'New conversation'),
            el('small', '', dateLabel(row.updatedAt)),
          )
          if (row.id === thread?.id) b.append(icon('check'))
          list.append(b)
        }
        if (!list.childElementCount) list.textContent = 'No matching conversations.'
      }
      search.oninput = filter
      filter()
    } catch (e) {
      list.textContent = errorText(e)
    }
  }
  async function openThread(id?: string, initial = false) {
    if (active || (!initial && switching) || context().problem.retry) return
    typing.finish()
    if (!initial) alien.reset()
    clearTimeout(scrollTimer)
    if (thread) save('scroll', String(scroll))
    switching = true
    update()
    clearError()
    try {
      if (initial) {
        const catalog = await request<Catalog>('/chat')
        available = catalog.available
        model = catalog.model
        id = catalog.active
      } else if (!id) id = (await request<Thread>('/chat/threads', {})).id
      if (!id) throw Error('No conversation selected.')
      const loaded = await request<Thread & { messages: Message[] }>(detailsPath(id))
      if (!initial) await request<Thread>(detailsPath(id), { active: true }, 'PATCH')
      rehearsal = undefined
      thread = loaded
      writer.setLanguage(thread.language)
      writer.set(load('draft') || '')
      generalChat = load('scope') === 'general'
      scroll = Number(load('scroll') ?? -1)
      selectionText = ''
      label()
      selection()
      inspect(false)
      transcript.replaceChildren()
      for (const msg of loaded.messages) {
        if (msg.role === 'assistant' && msg.status !== 'completed') continue
        const row = messageRow(
          msg.role,
          msg.content,
          msg.label + (msg.revision !== null ? ' · r' + msg.revision : ''),
        )
        if (msg.role === 'assistant' && msg.label.startsWith('Ghost · ')) foldGuide(row)
        if (msg.role === 'user' && msg.status !== 'completed')
          row.append(el('small', 'chat-note', msg.status === 'running' ? 'Awaiting a reply' : msg.status))
        if (
          msg.role === 'assistant' &&
          !msg.label.startsWith('Ghost · ') &&
          (msg.problemId ? !msg.label.endsWith('Reviewer interview') : msg.label === 'General')
        ) {
          memory.attach(row, msg.id.slice(0, -2), msg.problemId, msg.label)
        }
        transcript.append(row)
      }
      if (!transcript.childElementCount) welcome()
      reveal()
    } catch (e) {
      fail(errorText(e), () => openThread(id, initial))
    } finally {
      switching = false
      update()
    }
    if (!initial) input.focus()
  }
  writer.language.onchange = async () => {
    if (!thread || active || switching) return
    writer.language.disabled = true
    const current = thread.id
    try {
      const result = await request<Thread>(
        detailsPath(current),
        { language: writer.language.value },
        'PATCH',
      )
      if (current === thread?.id) {
        thread.language = result.language
        writer.setLanguage(result.language)
        if (transcript.querySelector('.chat-welcome')) welcome()
      }
    } catch (e) {
      if (thread?.id === current) {
        writer.setLanguage(thread.language)
        fail(errorText(e))
      }
    } finally {
      update()
    }
  }
  function cancelJob(id: string) {
    request(jobPath(id) + '/cancel', {}).catch(() => {})
  }
  function stop(stale: boolean) {
    const pending = active
    if (!pending) return
    active = undefined
    if (pending.job) cancelJob(pending.job)
    if (!stale && pending.preview) {
      pending.bubble.replaceWith(messageRow('assistant', pending.preview, 'Stopped · Partial answer'))
    } else pending.bubble.remove()
    pending.row.append(el('small', 'chat-note', stale ? 'Draft changed · Reply discarded' : 'Stopped'))
    update()
    selection()
  }
  function valid(pending: Reply) {
    if (active !== pending || pending.thread !== thread?.id) return false
    if (!pending.problem) return true
    const p = context().problem
    return (
      p.attemptId === pending.problem.attemptId &&
      p.id === pending.problem.id &&
      generation === pending.generation &&
      (!pending.guide || pending.guide()) &&
      (pending.revision === undefined || p.draft.revision === pending.revision)
    )
  }

  function adaptGhost(request: GhostRequest) {
    if (!request.current() || !thread || active || switching || context().problem.retry || rehearsal) {
      toast('Finish your current conversation, then reopen Adapt.')
      return
    }
    if (generalChat && input.value.trim()) {
      toast('Send or clear your general message before asking for a guide.')
      return
    }
    if (generalChat) choose(false)
    selectionText = ''
    selection()
    void send(request.question, request)
  }
  async function send(prompt?: string, ghost?: GhostRequest) {
    if (!thread || active || switching || context().problem.retry || (!prompt && !writer.valid())) return
    typing.finish()
    const question = prompt ?? input.value
    if (!prompt && !rehearsal) {
      const action = memory.intent(question)
      if (action) {
        if (action !== 'hold') {
          writer.set('')
          persist()
        }
        return
      }
    }
    if (!prompt && !generalChat && context().problem.variant !== 'discussion') {
      const action = mentor.localIntent(question)
      if (action) {
        writer.set('')
        persist()
        inspect(false)
        action()
        return
      }
    }
    mentor.clear()
    const problem = generalChat ? undefined : context().problem
    let tag = rehearsal?.title ?? (problem ? name(problem) + ' · ' + variant(problem) : 'General')
    if (ghost) tag = 'Ghost · ' + tag
    const row = messageRow('user', question, tag)
    const bubble = messageRow('assistant', '', '')
    const body = bubble.querySelector<HTMLElement>('.chat-message-body')!
    bubble.querySelector('button')!.hidden = true
    body.append(
      el(
        'small',
        'chat-pending',
        problem?.variant === 'discussion'
          ? 'Reviewing your answers…'
          : 'Thinking…',
      ),
    )
    const pending: Reply = { thread: thread.id, problem, generation, row, bubble, preview: '' }
    pending.guide = ghost?.current
    active = pending
    clearError()
    inspect(false)
    transcript.querySelector('.chat-welcome')?.remove()
    clearReplies()
    transcript.append(row, bubble)
    if (!prompt) {
      writer.set('')
      persist()
    }
    update()
    selection()
    jump()
    try {
      if (problem) await flush()
      if (!valid(pending)) return
      pending.revision = problem?.draft.revision
      if (problem) {
        tag += ' · r' + pending.revision
        const ref = row.querySelector('small')!
        ref.textContent = ref.title = tag
      }
      const attachment = selectionText
      const focus = context()
      if (problem && focus.caseNumber) {
        tag += ' · Case ' + focus.caseNumber
        const ref = row.querySelector('small')!
        ref.textContent = ref.title = tag
      }
      let job = await request<Job>('/chat', {
        threadId: pending.thread,
        message: question,
        ghost: ghost?.scope,
        ...(rehearsal ? { interviewId: rehearsal.id, interviewRevision: rehearsal.revision } : {}),
        ...(problem
          ? {
              problemId: problem.id,
              attemptId: problem.attemptId,
              revision: pending.revision,
              selection: attachment || undefined,
              caseId: focus.caseId,
            }
          : {}),
      })
      pending.job = job.id
      if (!valid(pending)) {
        cancelJob(job.id)
        return
      }
      if (job.threadId !== thread.id) throw Error('This reply belongs to a different conversation.')
      const deadline = Date.now() + 180000
      while (job.status === 'running') {
        if (job.threadId !== thread.id || job.id !== pending.job) throw Error('Unexpected reply.')
        if (Date.now() > deadline) throw Error('Prometheus timed out. Try a shorter question.')
        if (job.text && job.text !== pending.preview) {
          pending.preview = job.text
          render(body, job.text)
          if (scroll === -1) jump()
        }
        await new Promise((resolve) => setTimeout(resolve, 460))
        if (!valid(pending)) return
        job = await request<Job>(jobPath(job.id))
        if (!valid(pending)) return
      }
      if (job.status === 'stale') {
        stop(true)
        return
      }
      if (job.status !== 'completed' || !job.text.trim())
        throw Error(job.error || 'Prometheus did not finish. Try again.')
      if (job.threadId !== thread.id || job.id !== pending.job)
        throw Error('This reply belongs to a different conversation.')
      const source = job.model === 'python-check' ? 'Local Python check' :
        job.model === 'problem-contract' ? 'Problem statement' : ''
      if (!source) {
        model = job.model
        available = true
      }
      const reply = messageRow(
        'assistant',
        job.text,
        source ? source + ' · ' + tag : tag,
      )
      if (ghost) foldGuide(reply)
      bubble.replaceWith(reply)
      if (!ghost && !rehearsal && problem?.variant !== 'discussion')
        memory.attach(reply, job.id, problem?.id ?? null, tag)
      const speak = (ms: number) => {
        if (!rehearsal) alien.delivered(reply, job.reactions, ms)
      }
      // Keep result receipts and closed code proposals immediately available.
      if (ghost || job.model === 'python-check') speak(0)
      else typing.start(reply, thread.language === 'es', speak)
      if (problem) {
        if (attachment === selectionText) selectionText = ''
        onAssisted()
      }
      if (problem && problem.variant !== 'discussion' && pending.revision !== undefined) {
        mentor.afterReply(question, job.text, job.id, problem, pending.revision, reply, ghost?.current)
      }
      if (!ghost) offerReplies(job.text)
      if (scroll === -1) jump()
    } catch (e) {
      if (!valid(pending)) return
      if (pending.job) cancelJob(pending.job)
      bubble.remove()
      row.append(el('small', 'chat-note', 'No answer'))
      const reason = errorText(e)
      if (/offline|unavailable|connect/i.test(reason)) available = false
      if (!pending.job && !input.value && !prompt) {
        writer.set(question)
        persist()
      }
      fail(reason, () =>
        ghost ? adaptGhost(ghost) : send(input.value === question ? undefined : question),
      )
    } finally {
      if (active === pending) {
        if (!valid(pending)) stop(true)
        else {
          active = undefined
          update()
          selection()
        }
      }
    }
  }
  function changed() {
    generation++
    mentor.clear()
    if (active?.problem) stop(true)
    if (!generalChat) alien.cancelSequence()
    selectionText = ''
    selection()
    inspect(false)
    if (!generalChat) {
      clearReplies()
      clearError()
    }
  }
  function navigate() {
    typing.finish()
    if (rehearsal) {
      if (active) stop(true)
      choose(previousScope)
    }
    alien.reset()
    changed()
    label()
    if (transcript.querySelector('.chat-welcome')) welcome()
  }
  panel.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!inspector.hidden) {
        inspect(false)
        scope.focus()
      } else if (!bar.querySelector('#mentorGuide')?.hasAttribute('hidden')) {
        mentor.clear()
      } else hide()
    }
  }
  panel.addEventListener('focusout', (e) => {
    if (e.target instanceof Node && bar.contains(e.target) && !bar.contains(e.relatedTarget as Node | null))
      inspect(false)
  })
  window.addEventListener('pagehide', () => {
    save('scroll', String(scroll))
    if (!active?.job) return
    fetch('/api/practice' + jobPath(active.job) + '/cancel', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-Practice-Request': '1' },
      body: JSON.stringify({ requestId: crypto.randomUUID() }),
    }).catch(() => {})
  })
  inspect(false)
  label()
  selection()
  if (!context().problem.retry) openThread(undefined, true)
  return {
    alien,
    submitted: mentor.submitted,
    adaptGhost,
    pause() {
      typing.finish()
      if (active) stop(true)
      mentor.clear()
      alien.reset()
    },
    resume() {
      if (!thread) void openThread(undefined, true)
    },
    changed,
    navigate,
    rehearse(source: Rehearsal) {
      typing.finish()
      if (active || switching || !thread || input.value.trim()) {
        toast('Send or clear your current message and wait for chat to be ready.')
        return false
      }
      if (!rehearsal) previousScope = generalChat
      rehearsal = source
      selectionText = ''
      generalChat = true
      clearReplies()
      clearError()
      inspect(false)
      label()
      selection()
      if (transcript.querySelector('.chat-welcome')) welcome()
      const spanish = thread.language === 'es'
      writer.set(
        load('rehearsal:' + source.id + ':' + source.revision) ||
          (source.stage === 'debrief'
            ? spanish
              ? 'Compara mis respuestas con los criterios. Dame una fortaleza y una mejora.'
              : 'Review my answers against the criteria. Give me one strength and one improvement.'
            : spanish
              ? 'Hazme una sola pregunta sobre mi respuesta, sin darme la solución.'
              : 'Ask one short follow-up about my answer. Do not give me a solution.'),
      )
      input.focus()
      input.select()
      return true
    },
    compose(text: string) {
      if (!thread || switching || active) return toast('Wait for chat to be ready.')
      if (input.value.trim()) return toast('Your unsent message is still here. Send or clear it first.')
      choose(false)
      writer.set(text)
      persist()
      input.focus()
    },
    selection,
    reveal,
    focus() {
      reveal()
      input.focus()
    },
  }
}
