import type { CompanyResult, InputCase, OutputCase } from '../../execution/runner'
export type Rating = 'known' | 'practice' | 'learn' | null
export interface Summary {
  id: string
  number: number
  group: string
  variant: 'classic' | 'real-world' | 'function' | 'method' | 'discussion'
  twinId: string | null
  title: string
  flagged: boolean
  rating: Rating
  solved: boolean
  difficulty: string
  tags: string[]
}
export const interviewId = 'interview:signal'
export const reviewerId = 'junli:84:real-world'
export const company = (p: Summary) => ['discussion', 'method', 'function'].includes(p.variant)
export const formatName = (p: Summary) =>
  p.group.startsWith('P-') ? 'Original' : ({
    classic: 'Classic',
    'real-world': 'Real World',
    function: 'Function',
    method: 'Method',
    discussion: 'Interview',
  })[p.variant]
export const filename = (p: Summary) =>
  company(p)
      ? p.group.split(' · ').pop() + '_' + p.variant
      : p.group + '-' + p.variant
export interface Draft {
  id: string
  revision: number
  code: string
  anchor: number
  head: number
  hash: string
  savedAt: string
}
export interface Example extends InputCase {
  expected: number[] | number | string | CompanyResult
  explanation: string
}
export interface Snapshot {
  retry: boolean
  id: string
  attemptId: string
  action: 'run' | 'submit' | 'reset'
  revision: number
  hash: string
  code: string
  status: string
  stale: boolean
  assisted: boolean
  createdAt: string
  message: string
  results: Array<InputCase & OutputCase & { passed: boolean; expected: Example['expected'] }>
}
export interface Problem extends Summary {
  retry: boolean
  description: string
  followupCount: number
  versions: Array<{id:string;number:number;title:string}>
  returnRules: Array<{ variant: Summary['variant']; rule: string }>
  constraints: string[]
  examples: Example[]
  version: string
  starter: string
  attemptId: string
  assisted: boolean
  draft: Draft
  history: Snapshot[]
  source: { catalog: string }
}
export interface Solution {
  title: string
  code: string
  time: string
  space: string
  explanation: string
}
export interface SavedReference {
  title: string
  code: string
  archiveId?: string
}
export interface Receipt {
  id: string
  cases: InputCase[]
  runner: string
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public current?: Draft,
  ) {
    super(message)
  }
}
export async function request<T>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const data = body ? JSON.stringify({ requestId: crypto.randomUUID(), ...body }) : undefined
  const headers = { 'Content-Type': 'application/json', 'X-Practice-Request': '1' }
  // A disconnected write may have committed. Resend only the original request ID.
  for (let retry = 0; ; retry++) {
    try {
      const response = await fetch('/api/practice' + path, {
        method,
        headers,
        body: data,
        redirect: 'error',
        signal: AbortSignal.timeout(path.startsWith('/transfer') ? 90000 : 8000),
      })
      const value = await response.json()
      if (!response.ok)
        throw new ApiError(value.message || 'Could not complete request.', response.status, value.current)
      return value
    } catch (e) {
      if (e instanceof ApiError) throw e
      if (path === '/transfer/apply' || path.endsWith('/restore'))
        throw Error('Transfer status unknown. Reopen Practice and check the recovery list before trying again.')
      if (retry || path === '/session')
        throw new Error('Connection lost. Keep this window open and relaunch Practice.')
    }
  }
}
export async function authenticate() {
  const token = new URLSearchParams(location.hash.slice(1)).get('ticket')
  if (token) {
    history.replaceState(null, '', location.pathname)
    await request('/session', { ticket: token })
  }
}
export async function connect() {
  const lock = await request<{ problemId: string | null }>('/retry')
  if (lock.problemId) return request<Problem>('/problems/' + encodeURIComponent(lock.problemId))
  const page = await request<{ items: Summary[] }>('/problems')
  if (!page.items.length) throw Error('No qualified exercises found.')
  let preferred: string | null | undefined
  try {
    preferred = sessionStorage.getItem('practice.problem') || localStorage.getItem('practice.problem')
  } catch {}
  const first = page.items.find((p) => p.id === preferred) ?? page.items[0]
  return request<Problem>('/problems/' + encodeURIComponent(first.id))
}
