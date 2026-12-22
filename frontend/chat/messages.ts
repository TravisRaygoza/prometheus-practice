import { button, el, toast } from '../components/ui'
import { codeBox } from '../components/lesson'

export type Role = 'user' | 'assistant'
export type Language = 'auto' | 'en' | 'es'
export interface Thread {
  id: string
  title: string
  updatedAt: string
  language: Language
}
export interface Message {
  id: string
  role: Role
  content: string
  label: string
  status: string
  createdAt: string
  problemId: string | null
  revision: number | null
}

// All content, including fenced labels and HTML-looking text, becomes text nodes.
function prose(parent: HTMLElement, raw: string) {
  for (const paragraph of raw.trim().split(/\n\s*\n/)) {
    if (!paragraph) continue
    const p = el('p')
    const text = paragraph.replace(/^#{1,4}\s+(.+)$/gm, '**$1**').replace(/^\s*[-*]\s+/gm, '• ')
    for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
        p.append(el('code', 'inline', part.slice(1, -1)))
      else if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
        p.append(el('strong', '', part.slice(2, -2)))
      else p.append(part)
    }
    parent.append(p)
  }
}

function copy(text: string) {
  navigator.clipboard.writeText(text).then(
    () => toast('Copied'),
    () => toast('Select the text to copy it.'),
  )
}

function fenced(language: string, code: string) {
  if (!language || /^(py|python3?)$/i.test(language)) return codeBox(code)
  const wrap = el('div', 'codebox')
  const bar = el('div', 'row')
  bar.append(
    el('small', '', language.slice(0, 30)),
    el('div', 'spacer'),
    button('Copy', () => copy(code), 'small', 'copy'),
  )
  wrap.append(bar, el('pre', 'python', code))
  return wrap
}

export function render(body: HTMLElement, text: string) {
  body.replaceChildren()
  let language: string | undefined
  let lines: string[] = []
  const flush = () => {
    if (language === undefined) prose(body, lines.join('\n'))
    else body.append(fenced(language, lines.join('\n')))
    lines = []
  }
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const match = line.match(/^\s*```([^`]*)$/)
    if (match && (language === undefined || !match[1].trim())) {
      flush()
      language = language === undefined ? match[1].trim() : undefined
    } else lines.push(line)
  }
  flush()
}

export function messageRow(role: Role, text: string, label = '') {
  const row = el('div', 'chat-message')
  row.dataset.role = role
  const bar = el('div', 'chat-meta')
  const name = el('span', '', role === 'user' ? 'You' : 'Prometheus')
  const ref = el('small', '', label)
  ref.title = label
  const copyButton = button('', () => copy(text), 'icon', 'copy')
  copyButton.title = copyButton.ariaLabel = 'Copy message'
  bar.append(name, ref, copyButton)
  const body = el('div', 'chat-message-body')
  row.append(bar, body)
  render(body, text)
  return row
}
