import { button } from '../components/ui'

// Practice receives a complete, checked reply. Reveal the already formatted
// text once, without reparsing partial Markdown, Python or control sequences.
export function replyTyping(follow: () => void) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let complete: (() => void) | undefined
  const finish = () => complete?.()
  reduce.addEventListener('change', finish)
  document.addEventListener('visibilitychange', finish)
  window.addEventListener('pagehide', finish)

  function start(row: HTMLElement, spanish: boolean, speak: (ms: number) => void) {
    finish()
    if (document.hidden || reduce.matches || !row.getClientRects().length || !Intl.Segmenter) return speak(0)
    const body = row.querySelector<HTMLElement>('.chat-message-body')!
    const meta = row.querySelector<HTMLElement>('.chat-meta')!
    const parts: { node: Text; value: string; block: HTMLElement; line: HTMLElement }[] = []
    for (const block of body.querySelectorAll<HTMLElement>(':scope > p, :scope > .codebox')) {
      const line = block.querySelector('pre') ?? block
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        const node = n as Text
        if (node.length) parts.push({ node, value: node.data, block, line })
      }
    }
    const answer = parts.map((p) => p.value).join('')
    if (!answer) return speak(0)
    // Grapheme boundaries keep accents, flags and joined emoji intact.
    const chars = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(answer)
    const ends = Array.from(chars, ({ index, segment }) => index + segment.length)
    const duration = Math.min(3000, Math.max(220, ends.length * 9))
    // Read the original paragraphs for choreography before shortening the nodes.
    speak(duration)
    const skip = button(spanish ? 'Ver todo' : 'Show now', finish, 'chat-skip')
    meta.querySelector('small')!.after(skip)
    row.setAttribute('aria-busy', 'true')
    for (const { node, block } of parts) {
      node.data = ''
      block.hidden = true
    }
    let index = 0,
      offset = 0,
      raf = 0
    let cursor: HTMLElement | undefined
    function write(end: number) {
      while (index < parts.length && offset < end) {
        const { node, value, block, line } = parts[index]
        if (cursor !== line) {
          cursor?.classList.remove('chat-cursor')
          cursor = line
          cursor.classList.add('chat-cursor')
          block.hidden = false
        }
        const amount = Math.min(end - offset, value.length - node.length)
        node.appendData(value.slice(node.length, node.length + amount))
        offset += amount
        if (node.length === value.length) index++
      }
    }
    complete = () => {
      complete = undefined
      cancelAnimationFrame(raf)
      write(answer.length)
      cursor?.classList.remove('chat-cursor')
      if (document.activeElement === skip)
        meta.querySelector<HTMLButtonElement>('button.icon')?.focus({ preventScroll: true })
      skip.remove()
      row.removeAttribute('aria-busy')
      if (row.isConnected) follow()
    }
    const began = performance.now()
    function tick(now: number) {
      const fraction = Math.max(0, now - began) / duration
      if (fraction >= 1 || !row.isConnected || !document.body.classList.contains('chat-open')) return finish()
      const end = ends[Math.floor(ends.length * fraction)]
      if (end > offset) {
        write(end)
        follow()
      }
      raf = requestAnimationFrame(tick)
    }
    tick(began)
  }
  return { start, finish }
}
