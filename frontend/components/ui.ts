const paths = {
  library: 'M3 4v16M8 4v16M13 5l2 15M17 4l4 15',
  down: 'm6 9 6 6 6-6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  panels: 'M3 5h18v14H3zM10 5v14',
  expand: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5',
  keyboard: 'M2 5h20v14H2zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 12h.1m3.9 0h.1m3.9 0h.1M9 15h6',
  flag: 'M5 21V4c5-5 9 4 15 0v11c-6 4-10-5-15 0',
  bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z',
  check: 'm4 12 5 5 11-11',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  reset: 'M3 4v6h6M3.6 9A9 9 0 1 1 5 18',
  download: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
  play: 'M6 4l13 8-13 8z',
  send: 'M21 3 2 10l8 3 4 8zM10 13 21 3',
  stop: 'M5 5h14v14H5z',
  tests: 'M3 6h18v14H3zM7 3h10M7 11l3 2-3 2m6 0h4',
  x: 'M6 6l12 12M6 18 18 6',
  copy: 'M9 8h11v13H9ZM15 5V3H4v13h2',
  face: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM8.5 10h.3m6.4 0h.3',
  cloud: 'M7 17H6a4 4 0 0 1-.2-8A6.5 6.5 0 0 1 18 8a4.5 4.5 0 0 1 1 9m-11-2 3 3 5-6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
}
export function icon(name: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('glyph')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name as keyof typeof paths])
  svg.append(path)
  return svg
}
export function get<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, classname = '', text = '') {
  const n = document.createElement(tag)
  if (classname) n.className = classname
  if (text) n.textContent = text
  return n
}
export function button(label: string, click: () => void, classname = '', svg?: string) {
  const b = el('button', classname, label)
  if (svg) b.prepend(icon(svg))
  b.onclick = click
  return b
}
export function pressed(b: HTMLElement, value: boolean) {
  b.setAttribute('aria-pressed', String(value))
}
export function mountIcons() {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((n) => n.append(icon(n.dataset.icon!)))
}
let toastTimer: number
export function toast(message: string) {
  const n = get('toast')
  n.hidden = false
  n.textContent = message
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (n.hidden = true), 3500)
}
export function modal(title: string, ...nodes: Node[]) {
  const d = get<HTMLDialogElement>('dialog')
  get('modalTitle').textContent = title
  get('modalBody').replaceChildren(...nodes)
  get('close').onclick = () => d.close()
  d.onkeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      d.close()
    }
  }
  d.showModal()
  return d
}
export function split(id: string, min: number, max: number, apply: (value: number) => void) {
  const handle = get(id)
  const horizontal = handle.getAttribute('aria-orientation') === 'horizontal'
  function update(value: number) {
    const ratio = Math.min(max, Math.max(min, Math.round(value)))
    apply(ratio)
    handle.setAttribute('aria-valuenow', String(ratio))
  }
  handle.onkeydown = (e) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1 }[e.key]
    if (delta) {
      e.preventDefault()
      update(Number(handle.getAttribute('aria-valuenow')) + delta * 3)
    }
  }
  handle.onpointerdown = (e) => handle.setPointerCapture(e.pointerId)
  handle.onpointermove = (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return
    const box = handle.parentElement!.getBoundingClientRect()
    update(
      100 * (horizontal ? (box.bottom - e.clientY - 64) / box.height : (e.clientX - box.left) / box.width),
    )
  }
}
