import { useEffect, useRef, useState } from 'react'

export async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error || 'Request failed.')
    error.current = result.current
    throw error
  }
  return result
}

const fileUrl = path => 'file?path=' + encodeURIComponent(path)
const dirty = doc => doc.attempt !== undefined || doc.text !== doc.saved

// The write can succeed even when the reply is lost. Keep the attempted text
// until a read succeeds, including across a temporary connection failure.
async function confirmSave(doc) {
  const { text } = await api(fileUrl(doc.path))
  const matches = text === doc.attempt
  if (matches) doc.saved = text
  delete doc.attempt
  return matches
}

export function useWorkspace() {
  const [session, setSession] = useState(null)
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [pollError, setPollError] = useState('')
  const [result, setResult] = useState(null)
  const edits = useRef(0)
  const runs = useRef(0)
  const openFile = useRef(null)
  const switching = useRef(false)
  const pending = useRef(null)
  const timeout = useRef(null)
  const skipped = useRef({ revision: null, paths: new Set() })

  function display(doc) {
    openFile.current = doc
    setFile({ ...doc, dirty: dirty(doc) })
  }

  // Only one write can be in flight. Keep edits made during a write.
  async function flush() {
    clearTimeout(timeout.current)
    if (pending.current) return pending.current
    const doc = openFile.current
    if (!doc || !dirty(doc)) return
    pending.current = (async () => {
      try {
        if (doc.attempt !== undefined) await confirmSave(doc)
        while (doc.text !== doc.saved) {
          doc.attempt = doc.text
          try {
            await api(fileUrl(doc.path), { text: doc.attempt, previous: doc.saved })
            doc.saved = doc.attempt
            delete doc.attempt
          } catch (e) {
            if (!await confirmSave(doc)) throw e
          }
        }
        display(doc)
        setError('')
      } catch (e) {
        display(doc)
        const reason = /[.!?]$/.test(e.message) ? e.message : e.message + '.'
        const message = reason + ' Copy your edits before you reload the page.'
        setError(message)
        throw new Error(message)
      } finally {
        pending.current = null
      }
    })()
    return pending.current
  }

  function edit(text) {
    edits.current++
    const doc = openFile.current
    doc.text = text
    display(doc)
    clearTimeout(timeout.current)
    timeout.current = setTimeout(() => flush().catch(() => {}), 300)
  }

  async function select(path, create = false) {
    if (switching.current) return
    if (!create && path === openFile.current?.path) return
    switching.current = true
    try {
      await flush()
      const { text } = await api(fileUrl(path), create ? { text: '', previous: null } : undefined)
      await flush()
      display({ path, text, saved: text })
      if (create) {
        edits.current++
        setSession(s => s ? { ...s, files: [...new Set([...s.files, path])].sort() } : s)
      }
      setError('')
      return true
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      switching.current = false
    }
  }

  async function execute() {
    await flush()
    const doc = openFile.current
    const version = edits.current
    try {
      const output = await api('run', { path: doc.path, previous: doc.saved })
      runs.current++
      setResult({ ...output, version })
    } catch (e) {
      if (typeof e.current === 'string') {
        setResult(last => last && { ...last, stale: true })
        if (doc === openFile.current && version === edits.current && !dirty(doc)) {
          display({ path: doc.path, text: e.current, saved: e.current })
        }
      }
      throw e
    }
  }

  useEffect(() => {
    let refreshing = false
    async function refresh() {
      if (refreshing || document.hidden) return
      refreshing = true
      try {
        const run = runs.current
        const info = await api('session')
        setSession(info)
        // Ignore a poll that started before a newer result arrived.
        if (run === runs.current) {
          setResult(last => last && !last.stale && last.revision !== info.revision
            ? { ...last, stale: true } : last)
        }
        if (skipped.current.revision !== info.revision) {
          skipped.current = { revision: info.revision, paths: new Set() }
        }
        const doc = openFile.current
        if (!doc) {
          const candidates = info.files.includes(info.entry)
            ? [info.entry, ...info.files.filter(f => f !== info.entry)]
            : info.files
          const next = candidates.find(f => !skipped.current.paths.has(f))
          if (next && !await select(next)) skipped.current.paths.add(next)
        } else if (!switching.current && !pending.current) {
          if (!info.files.includes(doc.path)) {
            if (!dirty(doc)) {
              const fallback = info.files.includes(info.entry) ? info.entry : info.files[0]
              if (fallback) await select(fallback)
              else {
                openFile.current = null
                setFile(null)
              }
            }
          } else if (!dirty(doc)) {
            const before = doc.saved
            const { text } = await api(fileUrl(doc.path))
            if (doc === openFile.current && !dirty(doc) && doc.saved === before && text !== before) {
              display({ path: doc.path, text, saved: text })
            }
          }
        }
        setPollError('')
      } catch (e) {
        setPollError(e.message)
      } finally {
        refreshing = false
      }
    }
    function beforeClose(event) {
      const doc = openFile.current
      if (pending.current || (doc && dirty(doc))) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    refresh()
    const id = setInterval(refresh, 2500)
    window.addEventListener('beforeunload', beforeClose)
    return () => {
      clearInterval(id)
      window.removeEventListener('beforeunload', beforeClose)
    }
  }, [])
  const stale = result && (result.stale || result.version !== edits.current)
  return { session, file, error, pollError, select, edit, execute, result, stale }
}
