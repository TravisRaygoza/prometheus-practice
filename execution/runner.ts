export type Payload =
  | {
      users: string[]
      vouchers: { id: string; opens: number; closes: number; limit: number }[]
      events: { event_id: string; user: string; voucher: string; at: number; action: 'claim' | 'release' }[]
      cutoff: number
    }
  | { changes: string[]; ownershipCsv: string }
export type CompanyResult =
  | { user: string; available: string[] }[]
  | { reviewer: string | null; counts: Record<string, number>; unowned: string[] }

export interface InputCase {
  id: string
  nums?: number[]
  target?: number
  inputs?: Record<string, string | number | number[] | string[] | Payload>
}
export interface OutputCase {
  id: string
  value?: number[] | number | string | CompanyResult
  kind?: 'tuple' | 'int' | 'str' | 'list' | 'dict'
  unchanged?: boolean
  error?: string
  stdout?: string
}

// Pinned Pyodide 0.29.3. No CDN or runtime package installation.
const hashes = {
  'pyodide.js': '718d40f1c015dd25ec724cc8fc4e2325d6a45a92ae225121ff6953f224a16f72',
  'pyodide.asm.js': '1263f02b5b26099b96112378156f242dd98b39a8201ba7765e5fe3d455c5ce91',
  'pyodide.asm.wasm': 'e2f4ee75b325e35eb31bfb8c613d4dd5098f5502c156a97847686875b5025480',
  'pyodide-lock.json': '3256ffc76388de0e37f4b34d42ab484268d1afc675179ff97b2a5bb14f84ccac',
  'python_stdlib.zip': '4298b6ee445cb724c3973437da47789752b9e6ff4e26619026b283ec801fc46b',
}

let verified: Record<string, Blob> | undefined
async function assets(signal: AbortSignal) {
  if (verified) return verified
  const files = await Promise.all(
    Object.entries(hashes).map(async ([file, expected]) => {
      const response = await fetch('/practice/runtime/' + file, { signal, redirect: 'error' })
      if (!response.ok) throw Error('Unavailable Python runtime file: ' + file)
      const bytes = await response.arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const hex = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
      if (hex !== expected) throw Error('Python runtime integrity check failed: ' + file)
      return [file, new Blob([bytes])] as const
    }),
  )
  return (verified = Object.fromEntries(files))
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const text = (s: unknown) => typeof s === 'string' && [...s].length <= 2048
const strings = (a: unknown) => Array.isArray(a) && a.length <= 128 && a.every(text)

function validCompanyResult(runner: string, kind: unknown, value: unknown): value is CompanyResult {
  if (runner === 'reviewer_function') {
    return kind === 'dict' && record(value) && Object.keys(value).length === 3 &&
      (value.reviewer === null || text(value.reviewer)) && strings(value.unowned) &&
      record(value.counts) && Object.keys(value.counts).length <= 128 &&
      Object.entries(value.counts).every(([name, n]) => text(name) && Number.isSafeInteger(n))
  }
  return (runner === 'voucher_function' || runner === 'voucher_method') && kind === 'list' &&
    Array.isArray(value) && value.length <= 128 && value.every(row =>
      record(row) && Object.keys(row).length === 2 && text(row.user) && strings(row.available))
}

function parseOutput(runner: string, id: string, raw: unknown): OutputCase {
  if (typeof raw !== 'string' || raw.length > 50000) throw Error('Invalid Python response')
  const result = JSON.parse(raw)
  const { value, kind, error, stdout } = result
  if (typeof stdout !== 'string' || [...stdout].length > 2048) throw Error('Invalid Python transcript')
  if (typeof error === 'string' && error && [...error].length <= 1024 && value === undefined)
    return { id, error, stdout }
  if (error === undefined) {
    if (result.unchanged === true && validCompanyResult(runner, kind, value))
      return { id, kind, value, unchanged: true, stdout }
    const pair = Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger)
    if (runner === 'twoSum' && pair) return { id, value, stdout }
    if (runner === 'minSubArrayLen' && kind === 'int' && Number.isSafeInteger(value))
      return { id, kind, value, stdout }
    if (['minWindow', 'practice'].includes(runner) && kind === 'str' && typeof value === 'string' && [...value].length <= 2048)
      return { id, kind, value, stdout }
    if (['shortest_burst', 'shortest_covering_excerpt'].includes(runner) && kind === 'tuple' && pair)
      return { id, kind, value, stdout }
  }
  throw Error('Invalid Python case result')
}

// Only this controller knows the case IDs and run order. The worker receives one
// input per message. Its response cannot award credit or choose a different case.
export async function runPython(
  code: string,
  cases: InputCase[],
  signal: AbortSignal,
  onStatus: (status: string) => void,
  runner = 'twoSum',
): Promise<OutputCase[]> {
  if (![
    'practice', 'twoSum', 'minSubArrayLen', 'minWindow', 'shortest_burst', 'shortest_covering_excerpt',
    'voucher_function', 'voucher_method', 'reviewer_function',
  ].includes(runner))
    throw Error('Unsupported practice runner')
  if (!cases.length) throw Error('No test cases available')
  const local = new AbortController()
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.title = 'Isolated Python runner'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.src = '/practice/runner.html'
  const { port1, port2 } = new MessageChannel()
  const results: OutputCase[] = []
  let ready = false
  let timer = 0
  let stop: () => void = () => {}
  try {
    return await new Promise<OutputCase[]>((resolve, reject) => {
      stop = () => reject(new DOMException('Execution stopped', 'AbortError'))
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once: true })
      timer = window.setTimeout(() => reject(Error('Python startup timed out')), 20000)
      onStatus('Loading local Python')
      frame.onerror = () => reject(Error('Could not open isolated Python runner'))
      frame.onload = async () => {
        frame.onload = null
        try {
          const files = await assets(local.signal)
          if (local.signal.aborted || !frame.contentWindow) return
          // The sandbox has an opaque origin. Transfer only the private channel.
          frame.contentWindow.postMessage('practice:init', '*', [port2])
          port1.postMessage(files)
        } catch (error) {
          reject(error)
        }
      }
      port1.onmessageerror = () => reject(Error('Runner message failed'))
      port1.onmessage = ({ data }) => {
        try {
          if (data?.type === 'failed') throw Error('Isolated Python runtime failed. Try again.')
          if (!ready && data?.type === 'ready') {
            ready = true
            clearTimeout(timer)
            timer = window.setTimeout(
              () => reject(new DOMException('Tests exceeded 10 seconds', 'TimeoutError')),
              10000,
            )
          } else if (ready && data?.type === 'result') {
            results.push(parseOutput(runner, cases[results.length].id, data.raw))
          } else throw Error('Unexpected runner response')
          if (results.length === cases.length) return resolve(results)
          const { nums, target, inputs } = cases[results.length]
          onStatus('Running case ' + (results.length + 1) + ' of ' + cases.length)
          port1.postMessage({ code, runner, inputs: inputs ?? { nums, target } })
        } catch (error) {
          reject(error)
        }
      }
      document.body.append(frame)
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    local.abort()
    port1.close()
    port2.close()
    frame.remove()
  }
}
