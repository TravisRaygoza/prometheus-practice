// Typed surface of the local Jun Li matcher used by Practice.
import type { EditorState, Extension, StateField, StateEffectType } from '@codemirror/state'
import type { Highlighter } from '@lezer/highlight'

export interface GuideRow {
  index: number
  goal: string
  text: string
  original: boolean
}
export interface GuideStep {
  row: GuideRow
  done: boolean
  docLine?: number
}
export type DisplayMode = 'side' | 'inline'
export interface Guide {
  readonly visible: readonly GuideRow[]
}
export interface Guidance {
  guide: Guide | null
  mode: DisplayMode
  paused?: boolean
  pending: GuideRow[]
  referenceRows: GuideStep[]
}
export const ghostGuideField: StateField<Guidance>
export const ghostLayer: Extension
export const ghostTheme: Extension
export const setGhostDisplay: StateEffectType<DisplayMode>
export const showGhostGuide: StateEffectType<Guide | null>
export function matchedBeyondStarter(
  guide: Guide,
  doc: EditorState['doc'],
  starter: string,
  tabSize: number,
): number
export function referenceNode(doc: Document, row: GuideRow, covered: number): HTMLDivElement
export function prepareGhostGuide(
  input: { level: number; source: string; starter?: string; rpnEntry?: string },
  highlighter: Highlighter,
): Guide | null
