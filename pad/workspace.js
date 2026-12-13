import { useEffect, useRef, useState } from 'react'

export async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Request failed.')
  return result
}

const fileUrl = path => 'file?path=' + encodeURIComponent(path)

export function useWorkspace() {
  const [session, setSession] = useState(null)
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const openFile = useRef(null)
  const switching = useRef(false)
  const pending = useRef(null)
  const timeout = useRef(null)

  function display(doc) {
    openFile.current = doc
    setFile({ ...doc })
  }

  // Only one write can be in flight. Keep edits made during a write.
  async function flush() {
    clearTimeout(timeout.current)
    if (pending.current) return pending.current
    const doc = openFile.current
    if (!doc || doc.text === doc.saved) return
    pending.current = (async () => {
      try {
        while (doc.text !== doc.saved) {
          const text = doc.text
          await api(fileUrl(doc.path), { text, previous: doc.saved })
          doc.saved = text
          display(doc)
          setError('')
        }
      } catch (e) {
        setError(e.message + ' Copy your edits before you reload the page.')
        throw e
      } finally {
        pending.current = null
      }
    })()
    return pending.current
  }

  function edit(text) {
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
      if (create) setSession(s => ({ ...s, files: [...new Set([...s.files, path])].sort() }))
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      switching.current = false
    }
  }

  useEffect(() => {
    let refreshing = false
    async function refresh() {
      if (refreshing || document.hidden) return
      refreshing = true
      try {
        const info = await api('session')
        setSession(info)
        const doc = openFile.current
        if (!doc) await select(info.files.includes(info.entry) ? info.entry : info.files[0] || info.entry)
        else if (!switching.current && doc.text === doc.saved && !pending.current) {
          const before = doc.saved
          const { text } = await api(fileUrl(doc.path))
          if (doc === openFile.current && doc.text === before && doc.saved === before && text !== before) {
            display({ path: doc.path, text, saved: text })
          }
        }
      } catch (e) {
        setError(e.message)
      } finally {
        refreshing = false
      }
    }
    function beforeClose(event) {
      const doc = openFile.current
      if (pending.current || (doc && doc.text !== doc.saved)) {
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
  return { session, file, error, select, edit, flush }
}
