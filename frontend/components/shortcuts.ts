import { button, el, get, modal } from './ui'
import '../styles/shortcuts.css'

// Only the practice workspace installs these bindings. Exams have their own editor.
const commands = [
  ['next', 'Next problem', 'N', 'Ctrl', 'nextProblem'],
  ['previous', 'Previous problem', 'P', 'Ctrl', 'previousProblem'],
  ['browse', 'Find a problem', 'B', 'Ctrl', 'browse'],
  ['twin', 'Switch version', 'M', 'Ctrl Shift', 'variants'],
  ['chat', 'Prometheus', 'J', 'Ctrl', 'assistant'],
  ['editor', 'Focus editor', 'E', 'Ctrl Shift', 'editor'],
  ['flag', 'Toggle flag', 'F', 'Ctrl Shift', 'flag'],
  ['tests', 'Toggle tests', 'T', 'Ctrl', 'collapse'],
  ['solutions', 'Solutions', 'S', 'Ctrl Shift', 'solutions'],
  ['ghost', 'Ghost Code', 'G', 'Ctrl Shift', 'ghost'],
  ['history', 'History', 'H', 'Ctrl Shift', 'history'],
  ['clean', 'Clean code', 'C', 'Ctrl Shift', 'clean'],
  ['reset', 'Fresh attempt', 'X', 'Ctrl Shift', 'reset'],
  ['run', 'Run', 'Enter', 'Ctrl', 'run'],
  ['submit', 'Submit', 'Enter', 'Ctrl Shift', 'submit'],
] as const

type Command = (typeof commands)[number][0]
type Actions = Record<Command, () => void>

export function keyboard(actions: Actions, enabled: (command: Command) => boolean) {
  const dialog = get<HTMLDialogElement>('dialog')
  const trigger = get('keys')
  const compact = get('editorKeys')
  const chat = get('chat')
  // Ctrl+/ comments a line outside macOS. Keep that editor binding intact.
  const mac = /Mac/.test(navigator.platform)
  const toggleKeys = mac ? 'Ctrl + / or Ctrl + ;' : 'Ctrl + ;'
  const keyLabel = (mod: string, key: string) => mod.split(' ').join(' + ') + ' + ' + key
  for (const [, label, key, mod, id] of commands) {
    if (!id) continue
    const node = get(id)
    node.setAttribute('aria-keyshortcuts', mod.replace('Ctrl', 'Control').replace(' ', '+') + '+' + key)
    if (['browse', 'assistant', 'solutions', 'clean', 'reset', 'history'].includes(id))
      node.title = (node.title || label) + ' (' + keyLabel(mod, key) + ')'
  }
  for (const b of [trigger, compact]) {
    b.title = 'Keyboard shortcuts (' + toggleKeys + ')'
    b.setAttribute('aria-keyshortcuts', mac ? 'Control+/ Control+;' : 'Control+;')
    b.onclick = open
  }
  function open() {
    const menu = el('div', 'keyMenu')
    const note = el(
      'p',
      'keyNote',
      toggleKeys + ' toggles this list. Press a letter here, or use the full shortcut in the editor.',
    )
    const grid = el('div', 'keyGrid')
    const help = el(
      'p',
      'keyNote',
      'Clean code restores the starter in this attempt. Fresh attempt saves your code in History and starts over. Solutions and Ghost count as assistance.',
    )
    const items = new Map<string, HTMLButtonElement>()
    for (const [id, label, key, mod] of commands) {
      const item = button(
        '',
        () => {
          if (!enabled(id)) return
          dialog.close()
          actions[id]()
        },
        'keyAction',
      )
      item.disabled = !enabled(id)
      item.dataset.command = id
      item.append(el('span', '', label), el('kbd', '', keyLabel(mod, key)))
      grid.append(item)
      if (key !== 'Enter') items.set(key, item)
    }
    menu.append(
      note,
      grid,
      help,
      el(
        'p',
        'keyNote',
        'Esc closes tests or chat. Esc then Tab leaves the editor. Use Ctrl + . and Ctrl + , if N or P is reserved. ⌘ Z undoes an edit. ⌘ F searches your code.',
      ),
    )
    modal('Keyboard shortcuts', menu)
    dialog.scrollTop = 0
    const close = dialog.onkeydown
    dialog.onkeydown = (event) => {
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === 'Escape') return close?.call(dialog, event)
      const item = items.get(event.key.toUpperCase())
      if (item) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) item.click()
      }
    }
  }

  document.addEventListener(
    'keydown',
    (event) => {
      if (
        !event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented ||
        event.isComposing ||
        document.body.matches('.retry-elsewhere,.protectedExam')
      )
        return
      const key = event.key.toUpperCase()
      const menuKey = !event.shiftKey && (key === ';' || event.code === 'Semicolon' || (mac && key === '/'))
      if (dialog.open) {
        if (menuKey && dialog.querySelector('.keyMenu')) {
          event.preventDefault()
          if (!event.repeat) dialog.close()
        }
        return
      }
      // Period and comma are alternatives on keyboards where the browser reserves N or P.
      const binding = key === '.' ? 'N' : key === ',' ? 'P' : key
      const command = commands.find(
        ([, , letter, mod]) =>
          letter.toUpperCase() === binding && (mod === 'Ctrl Shift') === event.shiftKey,
      )?.[0]
      const target = event.target
      if (target instanceof Element) {
        if (chat.contains(target)) {
          if (!menuKey && command !== 'chat' && command !== 'editor') return
        } else if (
          target.closest('input, textarea, select, [contenteditable=true]:not(.cm-content), .cm-panel')
        )
          return
      }
      if (!menuKey && !command) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (menuKey) {
        if (trigger.getClientRects().length || enabled('browse')) open()
      } else if (command && enabled(command)) actions[command]()
    },
    true,
  )
}
