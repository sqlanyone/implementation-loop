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
    backgroundColor: '#fff',
    color: '#202332',
    fontSize: '14px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    lineHeight: '1.7',
  },
  '.cm-content, .cm-gutter': { padding: '14px 0' },
  '.cm-content': { caretColor: '#5057bf' },
  '.cm-line': { padding: '0 14px' },
  '.cm-gutters': {
    color: '#677085',
    backgroundColor: '#fff',
    borderRight: '1px solid #eceef3',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '24px', padding: '0 10px 0 8px' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#f5f6fc' },
  '.cm-activeLineGutter': { color: '#5057bf' },
  '.cm-cursor': { borderLeftColor: '#5057bf' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: '#e1e4fc',
  },
  '.cm-panels': { backgroundColor: '#f8f9fc', color: '#202332' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid #eceef3' },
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
    { tag: [tags.keyword, tags.operatorKeyword, tags.bool, tags.null], color: '#5057bf' },
    { tag: [tags.string, tags.special(tags.string), tags.regexp], color: '#28736e' },
    { tag: [tags.number, tags.color], color: '#944954' },
    { tag: [tags.typeName, tags.className, tags.function(tags.variableName)], color: '#5057bf' },
    { tag: tags.comment, color: '#687387', fontStyle: 'italic' },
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
