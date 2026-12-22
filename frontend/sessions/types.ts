import { request, type Receipt, type Snapshot, type Example } from '../components/practice'

export const modes = {
  today: 'Today',
  test: 'Test Me',
  weakness: 'Weakness Training',
  company: 'Backend Interview',
  surprise: 'Surprise Me',
  challenge: 'Prometheus Challenge',
}
export type Mode = keyof typeof modes
export interface Config {
  mode: Mode
  minutes: number
  count: number
  goal: string
  collection: string
  difficulty: string
  format: string
  topic: string
  complexity: boolean
}
export interface Answer {
  code: string
  anchor: number
  head: number
  plan: string
  time: string
  space: string
  explanation: string
  flagged: boolean
  skipped: boolean
}
export interface Item {
  title: string
  description: string
  constraints: string[]
  examples: Example[]
  starter: string
  cursor: number
  discussion: boolean
  answer: Answer
  outcome: string
  problemId?: string
  result?: Snapshot
  feedback?: string[]
  followups?: string[]
  attempts?: number
}
interface Session {
  id: string
  revision: number
  status: 'active' | 'paused' | 'grading' | 'completed' | 'abandoned'
  mode: Mode
  created: string
  config: Config
  index: number
}
export interface Exam extends Session {
  deadline: string
  items: Item[]
  work?: { index: number; code: string; receipt: Receipt }
}
export interface Step {
  problemId: string
  title: string
  reason: string
  prompt: string
  minutes: number
  stage: string
  outcome: string
  notes: string
}
export interface Today extends Session {
  items: Step[]
  starter: boolean
  quiet: boolean
}
export interface Home {
  today?: Today
  exam?: Exam
  recent: Array<{
    id: string
    mode: Mode
    created: string
    status: string
    count: number
    collection: string
  }>
  options?: { topics: string[]; collections: string[] }
}
export function examAction(s: Exam, data: object): Promise<Exam> {
  return request('/sessions/' + s.id + '/exam', { ...data, revision: s.revision })
}
