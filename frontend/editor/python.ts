import { ghostExtensions } from './ghost'
import { basicSetup } from 'codemirror'
import { autocompletion } from '@codemirror/autocomplete'
import { EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { indentWithTab, isolateHistory } from '@codemirror/commands'
import { python, pythonLanguage } from '@codemirror/lang-python'
import { tags as t, highlightTree } from '@lezer/highlight'
import type { Draft } from '../components/practice'
import { el } from '../components/ui'

const palette = HighlightStyle.define([
  { tag: t.keyword, class: 'keyword' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], class: 'method' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.variableName)], class: 'type' },
  { tag: [t.string, t.special(t.string)], class: 'str' },
  { tag: [t.number, t.bool, t.null], class: 'number' },
  { tag: t.comment, class: 'comment' },
  { tag: [t.operator, t.punctuation], class: 'punct' },
])
export function preview(code: string) {
  const pre = el('pre', 'python')
  let cursor = 0
  highlightTree(pythonLanguage.parser.parse(code), palette, (from, to, name) => {
    pre.append(code.slice(cursor, from), el('span', name, code.slice(from, to)))
    cursor = to
  })
  pre.append(code.slice(cursor))
  return pre
}

export function editor(
  parent: HTMLElement,
  draft: Draft,
  onChange: (codeChanged: boolean) => void,
  protectedMode = false,
) {
  const theme = EditorView.theme(
    {
      '&': { height: '100%', color: 'var(--white)', backgroundColor: 'transparent' },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { overflow: 'auto', lineHeight: '1.8', fontFamily: 'var(--mono)' },
      '.cm-content': { padding: '16px 0', caretColor: 'var(--mint)' },
      '.cm-line, .cm-ghost-space-row': { padding: '0 18px 0 12px' },
      '.cm-gutters': { backgroundColor: 'var(--gutter)', border: '0', color: '#8c8dab' },
      '.cm-lineNumbers .cm-gutterElement': { minWidth: '40px', padding: '0 6px 0 10px' },
      '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: '#25234d' },
      '.cm-activeLineGutter': { color: 'var(--white)' },
      '.cm-cursor,.cm-dropCursor': { borderLeft: '2px solid var(--mint)' },
      '.cm-selectionBackground,&.cm-focused .cm-selectionBackground': { backgroundColor: '#403a70' },
      '.cm-content ::selection': { backgroundColor: '#403a70' },
      '.cm-tooltip,.cm-panels': {
        backgroundColor: 'var(--card)',
        color: 'var(--white)',
        borderColor: 'var(--border)',
      },
      '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#484570', color: 'var(--mint)' },
      '.cm-matchingBracket': { outline: '1px solid #4b9394' },
    },
    { dark: true },
  )
  const initial = (draft: Draft) =>
    EditorState.create({
      doc: draft.code,
      selection: { anchor: draft.anchor, head: draft.head },
      extensions: [
        // Keep indentation, syntax highlighting and undo. Disable every completion
        // source in the protected editor, including explicit Ctrl+Space requests.
        ...(protectedMode
          ? [autocompletion({ override: [], activateOnTyping: false })]
          : ghostExtensions(palette)),
        basicSetup,
        python(),
        theme,
        syntaxHighlighting(palette),
        EditorState.tabSize.of(4),
        indentUnit.of('    '),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': 'Python solution',
          spellcheck: 'false',
          autocapitalize: 'off',
        }),
        Prec.low(keymap.of([indentWithTab])),
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.selectionSet) onChange(u.docChanged)
        }),
      ],
    })
  const view = new EditorView({ parent, state: initial(draft) })
  const views = new Map<string, { state: EditorState; top: number }>()
  return {
    view,
    switchDraft(next: Draft, reset = false) {
      if (reset) views.delete(draft.id)
      else views.set(draft.id, { state: view.state, top: view.scrollDOM.scrollTop })
      const cached = views.get(next.id)
      const same = cached && cached.state.doc.toString() === next.code
      draft = next
      view.setState(same ? cached.state : initial(next))
      if (same) view.scrollDOM.scrollTop = cached.top
      else view.dispatch({ scrollIntoView: true })
    },
    snapshot() {
      const { anchor, head } = view.state.selection.main
      return { code: view.state.doc.toString(), anchor, head }
    },
    replace(code: string, anchor = code.length, head = anchor) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: code },
        selection: { anchor, head },
        scrollIntoView: true,
        annotations: isolateHistory.of('full'),
      })
    },
  }
}
