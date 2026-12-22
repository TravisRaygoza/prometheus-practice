import { button, el, modal, toast } from './ui'
import { request, type Receipt } from './practice'
import { runPython, type OutputCase } from '../../execution/runner'
import './workshop.css'

type ExerciseJob = {
  id: string
  status: 'writing' | 'checking' | 'ready' | 'stopped' | 'failed' | 'opened'
  message: string
  title?: string
  brief?: string
  cases?: number
  runner?: Receipt
  programs?: string[]
  problemId?: string
}
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
export function workshop(open: (id: string) => void, back: () => void) {
  const panel = el('div', 'studyBox workshop')
  const dialog = modal('Create with Prometheus', panel)
  let token = 0,
    job = '',
    controller: AbortController | undefined
  const previous = button(
    'Offline set',
    () => {
      end()
      back()
    },
    'small',
    'left',
  )
  const intro = el(
    'p',
    'studyCopy',
    'Give me a scenario. I’ll turn it into a new Python problem and check two solutions before you start.',
  )
  const fields = el('div', 'studyGrid')
  function pick(name: string, id: string, options: string[][]) {
    const row = el('label', 'studyField', name)
    const optionsBox = el('select')
    optionsBox.id = id
    for (const [value, label] of options) optionsBox.add(new Option(label, value))
    row.append(optionsBox)
    fields.append(row)
    return optionsBox
  }
  const family = pick('Work with', 'exerciseFamily', [
    ['any', 'Surprise me'],
    ['window', 'Continuous windows'],
    ['pair', 'Index pairs'],
  ])
  const goal = pick('Return', 'exerciseGoal', [
    ['any', 'Choose for me'],
    ['count', 'Count'],
    ['shortest', 'Shortest length or gap'],
    ['longest', 'Longest length or gap'],
  ])
  const label = el('label', 'studyField', 'Topic or twist · optional')
  const topic = el('textarea')
  topic.rows = 2
  topic.maxLength = 180
  topic.id = 'exerciseTopic'
  topic.placeholder = 'Try a burst of API traffic with a limit on distinct clients.'
  label.append(topic)
  const detail = el('div', 'generatedPreview')
  const state = el(
    'p',
    'studyInfo',
    'Local AI · The topic guides the story. The preview shows the exact rule.',
  )
  state.id = 'exerciseStatus'
  state.role = 'status'
  const actions = el('div', 'row')
  const start = button('Generate', () => void generate(), 'primary')
  const stop = button(
    'Stop',
    () => {
      end()
      reset()
      say('stopped', 'Stopped. No exercise was added.')
    },
    'outline',
    'stop',
  )
  const accept = button('Open exercise', () => void enter(), 'primary', 'play')
  start.id = 'designStart'
  stop.id = 'designStop'
  accept.id = 'designAccept'
  const revise = button(
    'Edit choices',
    () => {
      end()
      reset()
      say('idle', 'Generate again to use these choices.')
      topic.focus()
    },
    'small',
    'left',
  )
  revise.id = 'designRevise'
  actions.append(start, stop, accept)
  panel.append(previous, revise, intro, fields, label, detail, state, actions)
  function preview(show: boolean) {
    intro.hidden = previous.hidden = fields.hidden = label.hidden = show
    detail.hidden = revise.hidden = !show
    start.className = show ? 'outline' : 'primary'
    start.textContent = show ? 'Try another' : 'Generate'
  }
  function say(status: string, message: string) {
    state.dataset.state = status
    state.textContent = message
  }
  function busy(value: boolean) {
    family.disabled = goal.disabled = topic.disabled = value
    start.hidden = value
    accept.hidden = true
    stop.hidden = !value
  }
  function reset() {
    detail.replaceChildren()
    preview(false)
    busy(false)
  }
  function end() {
    token++
    controller?.abort()
    controller = undefined
    if (job) {
      void request('/variations/jobs/' + job, { action: 'stop' }).catch(() => {})
      job = ''
    }
  }
  const valid = (epoch: number) => token === epoch && panel.isConnected && dialog.open
  const problem = (err: unknown) =>
    err instanceof Error ? err.message : 'Unable to check this exercise. Try another topic.'
  async function generate() {
    end()
    reset()
    busy(true)
    const epoch = token
    const scope = new AbortController()
    controller = scope
    say('writing', 'Asking Prometheus for a new rule and example…')
    try {
      let reply = await request<ExerciseJob>('/variations/create', {
        family: family.value,
        goal: goal.value,
        topic: topic.value.trim(),
      })
      const path = '/variations/jobs/' + reply.id
      if (!valid(epoch)) {
        void request(path, { action: 'stop' }).catch(() => {})
        return
      }
      job = reply.id
      const deadline = Date.now() + 90000
      while (reply.status === 'writing') {
        if (Date.now() > deadline) throw Error('Prometheus took too long. Retry or use the offline set.')
        await delay(450)
        if (!valid(epoch)) return
        reply = await request<ExerciseJob>(path)
        if (!valid(epoch)) return
      }
      if (reply.status !== 'checking' || !reply.runner || !reply.programs) throw Error(reply.message)
      const runs: OutputCase[][] = []
      for (const program of reply.programs) {
        if (!valid(epoch)) return
        say('checking', 'Checking reference ' + (runs.length + 1) + ' of 2 · ' + reply.cases + ' cases')
        runs.push(await runPython(program, reply.runner.cases, scope.signal, () => {}, reply.runner.runner))
      }
      if (!valid(epoch)) return
      reply = await request<ExerciseJob>(path, { action: 'qualify', runs })
      if (!valid(epoch)) return
      if (reply.status !== 'ready') throw Error(reply.message)
      detail.replaceChildren(el('strong', '', reply.title), el('p', '', reply.brief))
      preview(true)
      say(
        'ready',
        'Both solutions passed all ' +
          reply.cases +
          ' checks. Opening adds it to Problems → Generated by Prometheus.',
      )
      busy(false)
      accept.hidden = false
      accept.scrollIntoView({ block: 'nearest' })
    } catch (err) {
      if (valid(epoch)) {
        end()
        reset()
        say('failed', problem(err))
      }
    }
  }
  async function enter() {
    if (!job) return
    const epoch = token
    accept.disabled = true
    try {
      const ready = await request<ExerciseJob>('/variations/jobs/' + job, { action: 'open' })
      if (!valid(epoch)) return
      if (!ready.problemId) throw Error(ready.message)
      job = ''
      dialog.close()
      open(ready.problemId)
      toast(ready.message)
    } catch (err) {
      if (valid(epoch)) say('failed', problem(err))
    } finally {
      accept.disabled = false
    }
  }
  dialog.addEventListener('close', end, { once: true })
  const disconnect = new MutationObserver(() => {
    if (!panel.isConnected || !dialog.open) {
      disconnect.disconnect()
      end()
    }
  })
  disconnect.observe(dialog, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
  })
  for (const field of [topic, family, goal])
    field.oninput = () => {
      if (job) {
        end()
        reset()
        say('idle', 'Generate again to use these choices.')
      }
    }
  reset()
  topic.focus()
}
