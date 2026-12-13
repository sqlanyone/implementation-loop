import React, { useLayoutEffect, useRef } from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import {
  bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting,
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, EditorState, Transaction } from '@codemirror/state'
import {
  drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

const externalChange = Annotation.define()

const theme = EditorView.theme({
  '&': {
    height: '100%',
    width: '100%',
    backgroundColor: 'var(--code-bg)',
    color: 'var(--body)',
    fontSize: '14px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
  },
  '.cm-content': { padding: '14px 0', caretColor: 'var(--code-caret)' },
  '.cm-line': { padding: '0 14px' },
  '.cm-gutters': {
    color: 'var(--code-gutter-text)',
    backgroundColor: 'var(--code-gutter-bg)',
    borderRight: '1px solid var(--rule)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '24px', padding: '0 10px 0 8px' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--code-active-line)' },
  '.cm-activeLineGutter': { color: 'var(--accent-text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--code-caret)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--code-selection)',
  },
  '.cm-panels': { backgroundColor: 'var(--paper)', color: 'var(--ink)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--rule)' },
  '.cm-searchMatch': { backgroundColor: 'var(--status-stale-bg)', outline: '1px solid var(--status-stale-border)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--code-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft)' },
  '.cm-textfield': {
    backgroundColor: 'var(--sheet)',
    color: 'var(--ink)',
    border: '1px solid var(--control-border)',
    borderRadius: '4px',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--surface-subtle)',
    color: 'var(--ink)',
    border: '1px solid var(--control-border)',
    borderRadius: '4px',
  },
})

const extensions = [
  EditorState.allowMultipleSelections.of(true),
  lineNumbers(),
  history(),
  drawSelection(),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  indentOnInput(),
  bracketMatching(),
  search({ top: true }),
  highlightSelectionMatches(),
  EditorView.contentAttributes.of({
    'aria-label': 'Code editor',
    spellcheck: 'false',
    autocorrect: 'off',
    autocapitalize: 'off',
  }),
  theme,
  syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.bool, tags.null], color: 'var(--syn-keyword)' },
    { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--syn-string)' },
    { tag: [tags.number, tags.color], color: 'var(--syn-number)' },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--syn-function)' },
    { tag: [tags.typeName, tags.className], color: 'var(--syn-type)' },
    { tag: tags.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  ])),
]

function getLanguage(path) {
  if (/\.py$/i.test(path)) return [python(), indentUnit.of('    ')]
  if (/\.[cm]?ts$/i.test(path)) return [javascript({ typescript: true })]
  if (/\.tsx$/i.test(path)) return [javascript({ typescript: true, jsx: true })]
  if (/\.[cm]?jsx?$/i.test(path)) return [javascript({ jsx: /\.jsx$/i.test(path) })]
  return []
}

function syncValue(view, value) {
  const current = view.state.doc.toString()
  if (current === value) return
  const incoming = view.state.toText(value).toString()
  if (current === incoming) return

  // Keep positions and history mapped through the affected range.
  let from = 0
  let to = current.length
  let end = incoming.length
  while (from < to && from < end && current[from] === incoming[from]) from++
  while (to > from && end > from && current[to - 1] === incoming[end - 1]) {
    to--
    end--
  }
  view.dispatch({
    changes: { from, to, insert: incoming.slice(from, end) },
    annotations: [externalChange.of(true), Transaction.addToHistory.of(false)],
  })
}

export default function Editor({ active, path, value, onChange, onRun }) {
  const host = useRef(null)
  const editor = useRef(null)
  const wasActive = useRef(active)
  const callbacks = useRef({ onChange, onRun })

  useLayoutEffect(() => {
    callbacks.current = { onChange, onRun }
  }, [onChange, onRun])

  useLayoutEffect(() => {
    const view = new EditorView({ parent: host.current })
    editor.current = { view, path: undefined, files: new Map() }
    return () => {
      view.destroy()
      editor.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const session = editor.current
    const { view, files } = session
    if (path !== session.path) {
      if (session.path !== undefined) {
        files.set(session.path, { state: view.state, scroll: view.scrollSnapshot() })
      }
      const saved = files.get(path)
      view.setState(saved?.state ?? EditorState.create({
        doc: value,
        extensions: [
          extensions,
          getLanguage(path),
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                callbacks.current.onRun()
                return true
              },
              stopPropagation: true,
            },
            { key: 'Mod-s', run: () => true, stopPropagation: true },
            indentWithTab,
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && update.transactions.some(transaction =>
              transaction.docChanged && !transaction.annotation(externalChange)
            )) callbacks.current.onChange(update.state.doc.toString())
          }),
        ],
      }))
      session.path = path
      if (saved) {
        files.delete(path)
        view.dispatch({ effects: saved.scroll })
      } else {
        view.scrollDOM.scrollTop = 0
        view.scrollDOM.scrollLeft = 0
      }
    }
    syncValue(view, value)
  }, [path, value])

  useLayoutEffect(() => {
    if (active && !wasActive.current) editor.current.view.focus()
    wasActive.current = active
  }, [active])

  return <div ref={host} style={{ width: '100%', height: '100%', minWidth: 0, minHeight: 0 }} />
}
