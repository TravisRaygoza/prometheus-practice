import { el, button, toast } from '../components/ui'
import type { Language } from './messages'

const opening = '```python\n'
const closing = '\n```'
export function composer(
  submit: () => void,
  cancel: () => void,
  useSelection: () => void,
  persist: () => void,
) {
  const wrap = el('div', 'chat-write')
  const field = el('div', 'chat-field')
  const input = el('textarea')
  input.id = 'chatInput'
  input.placeholder = 'Ask Prometheus…'
  input.ariaLabel = 'Message Prometheus'
  input.rows = 2
  const caption = el('span')
  const hint = el('div', 'chat-hint')
  const send = button('', submit, '', 'send')
  send.id = 'chatSend'
  send.title = send.ariaLabel = 'Send message'
  const stop = button('Stop', cancel, '', 'stop')
  stop.id = 'chatStop'
  stop.hidden = true
  const language = el('select')
  language.id = 'chatLanguage'
  language.ariaLabel = language.title = 'Response language'
  for (const [value, title] of [
    ['auto', 'Auto'],
    ['en', 'EN'],
    ['es', 'ES'],
  ]) {
    const option = el('option', '', title)
    option.value = value
    language.append(option)
  }
  const selection = button('Use selection', useSelection, 'small')
  selection.id = 'chatSelection'
  const code = button('</>', () => toggleCode(), 'small')
  code.id = 'chatCode'
  code.ariaLabel = 'Format Python code'
  const helper = button('', () => {}, 'small')
  helper.hidden = true
  let pasteSpan: [number, number] | null = null
  let usable = false
  const chars = () => [...input.value].length
  const valid = () => !!input.value.trim() && chars() <= 6000
  function inside() {
    const prefix = input.value.slice(0, input.selectionStart)
    return (prefix.match(/^[ \t]*```/gm)?.length ?? 0) % 2 === 1
  }
  function toolbar() {
    const inCode = inside()
    code.setAttribute('aria-pressed', String(inCode))
    code.title = inCode ? 'Remove code fence' : 'Insert a Python block'
    field.classList.toggle('writing-code', inCode)
    const length = chars()
    caption.textContent =
      length > 5500
        ? length + ' / 6000 characters'
        : inCode
          ? 'Return adds a line · ⌘ Return sends'
          : 'Return to send · Shift + Return for a new line'
    caption.classList.toggle('failed', length > 6000)
    send.disabled = !usable || !valid()
    helper.hidden = !pasteSpan && !inCode
    if (pasteSpan) {
      helper.textContent = 'Format as code'
      helper.onclick = () => {
        if (pasteSpan) toggleCode(...pasteSpan)
      }
    } else if (inCode) {
      helper.textContent = 'After code'
      helper.onclick = () => {
        const idx = input.value.indexOf(closing, input.selectionStart)
        if (idx < 0) replace(input.value.length, input.value.length, closing + '\n')
        else {
          const end = idx + closing.length
          if (input.value[end] === '\n') {
            input.focus()
            input.setSelectionRange(end + 1, end + 1)
            toolbar()
          } else replace(end, end, '\n')
        }
      }
    }
  }
  function sync() {
    if (input.clientWidth) {
      input.style.height = 'auto'
      input.style.height = input.scrollHeight + 'px'
    }
    toolbar()
  }
  function replace(start: number, end: number, value: string, offset = value.length) {
    if (chars() - [...input.value.slice(start, end)].length + [...value].length > 6000) {
      toast('This message needs to fit in 6,000 characters.')
      return
    }
    input.focus()
    input.setRangeText(value, start, end, 'end')
    input.setSelectionRange(start + offset, start + offset)
    pasteSpan = null
    sync()
    persist()
  }
  function toggleCode(a = input.selectionStart, b = input.selectionEnd) {
    if (inside() && !pasteSpan) {
      const start = input.value.lastIndexOf('```', a)
      const from = input.value.indexOf('\n', start)
      const end = input.value.indexOf(closing, a)
      if (start >= 0 && from >= 0 && end >= from) {
        replace(start, end + closing.length, input.value.slice(from + 1, end))
        return
      }
    }
    const pre = (a && input.value[a - 1] !== '\n' ? '\n' : '') + opening
    const post = closing + (b < input.value.length && input.value[b] !== '\n' ? '\n' : '')
    replace(a, b, pre + input.value.slice(a, b) + post, pre.length + b - a)
  }
  input.onpaste = (e) => {
    const pasted = e.clipboardData?.getData('text/plain')?.replace(/\r\n?/g, '\n')
    pasteSpan = null
    if (pasted?.includes('\n') && !pasted.includes('```') && !inside()) {
      pasteSpan = [input.selectionStart, input.selectionStart + pasted.length]
    }
  }
  input.oninput = (e) => {
    if ((e as InputEvent).inputType !== 'insertFromPaste') pasteSpan = null
    sync()
    persist()
  }
  input.onselect = toolbar
  input.onclick = toolbar
  input.onkeyup = toolbar
  input.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (inside() && !e.metaKey && !e.ctrlKey) {
      const line = input.value.slice(0, input.selectionStart).split('\n').pop() || ''
      replace(
        input.selectionStart,
        input.selectionEnd,
        '\n' + (line.match(/^[\t ]*/)?.[0] ?? '') + (line.trimEnd().endsWith(':') ? '    ' : ''),
      )
    } else if (!send.disabled) submit()
  }
  const tools = el('div', 'chat-tools')
  tools.append(code, selection, language, el('div', 'spacer'), send, stop)
  field.append(input, tools)
  hint.append(caption, helper)
  wrap.append(field, hint)
  return {
    wrap,
    input,
    selection,
    language,
    stop,
    sync,
    replace,
    valid,
    set(text: string) {
      pasteSpan = null
      input.value = text
      sync()
    },
    setLanguage(value: Language) {
      language.value = value
      input.placeholder = value === 'es' ? 'Pregunta a Prometheus…' : 'Ask Prometheus…'
    },
    update(ready: boolean, running: boolean) {
      usable = ready && !running
      language.disabled = !usable
      stop.hidden = !running
      send.hidden = running
      sync()
    },
  }
}
