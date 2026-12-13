import React, { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Editor from './Editor.jsx'
import { useWorkspace } from './workspace.js'
import './style.css'

const Drawing = lazy(() => import('./Drawing.jsx'))

// A missing drawing bundle must never unmount the editor or its unsaved work.
class DrawingBoundary extends React.Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <div role="alert" className="warning">
      Draw is unavailable. Select Code to continue. Save or copy your edits before you reload the page.
    </div>
  }
}

const icons = {
  Code: 'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
  Draw: 'M4 15L17 2l5 5L9 20l-6 1zM14 5l5 5M4 15l5 5',
  Brief: 'M5 2h10l4 4v16H5zM14 2v5h5M9 12h6M9 16h5',
  time: 'M21 13a9 9 0 1 1-18 0 9 9 0 1 1 18 0M10 1h4M12 8v5l3 1',
  reset: 'M4 5v5h5M4 10a8 8 0 1 1 1 8',
  panel: 'M2 4h20v16H2zM9 4v16',
  plus: 'M12 4v16M4 12h16',
  folder: 'M2 5h8l2 3h10v12H2z',
  arrow: 'M6 9l6 6 6-6',
  run: 'M6 4l13 8-13 8z',
  done: 'M4 12l5 5 11-11',
  terminal: 'M4 5l7 7-7 7M13 19h7',
  pause: 'M8 6v12M16 6v12',
  pin: 'M9 3h6M10 3v6l-4 5v1h12v-1l-4-5V3M12 15v6',
}

function Icon({ name, size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    fill={name === 'run' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}

function BrandMark() {
  return <svg className="mark" width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 11V6.5C4 5.12 5.12 4 6.5 4H17.5C18.88 4 20 5.12 20 6.5V9.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M20 13V17.5C20 18.88 18.88 20 17.5 20H6.5C5.12 20 4 18.88 4 17.5V14.5" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M10.25 9.25L14.25 12L10.25 14.75" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

function FilePath({ path }) {
  if (!path) return <span className="path"/>
  const slash = path.lastIndexOf('/')
  if (slash < 0) return <span className="path" title={path}><span className="path-name">{path}</span></span>
  return <span className="path" title={path}>
    <span className="path-dir">{path.slice(0, slash + 1)}</span>
    <span className="path-name">{path.slice(slash + 1)}</span>
  </span>
}

function Timer() {
  const [since, start] = useState(null)
  const [elapsed, set] = useState(0)
  useEffect(() => {
    if (since === null) return
    const id = setInterval(() => set(Date.now() - since), 250)
    return () => clearInterval(id)
  }, [since])
  const fmt = n => String(Math.floor(n)).padStart(2, '0')
  return <div className="timer">
    <button title={since ? 'Pause timer' : 'Start timer'} aria-label={since ? 'Pause timer' : 'Start timer'} onClick={() => start(since ? null : Date.now() - elapsed)}>
      <Icon name={since ? 'pause' : 'time'}/>{fmt(elapsed / 60000)}:{fmt(elapsed / 1000 % 60)}
    </button>
    {!!elapsed && !since && <button aria-label="Reset timer" title="Reset timer" onClick={() => set(0)}><Icon name="reset"/></button>}
  </div>
}

function Tree({ paths, current, select, base = '' }) {
  const names = [...new Set(paths.map(p => p.slice(base.length).split('/')[0]))]
  return names.map(name => {
    const path = base + name
    const children = paths.filter(p => p.startsWith(path + '/'))
    if (children.length) return <details key={path} open>
      <summary><Icon name="arrow" size={12}/><Icon name="folder"/>{name}</summary>
      <div><Tree paths={children} current={current} select={select} base={path + '/'}/></div>
    </details>
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
    const lang = ext === 'py' ? 'PY' : ['ts', 'mts', 'cts'].includes(ext) ? 'TS' : '·'
    return <button key={path} title={path} aria-current={path === current} onClick={() => select(path)}>
      <b className={ext === 'py' ? 'python' : ''}>{lang}</b>{name}
    </button>
  })
}

function App() {
  const { session, file, select, edit, execute, result, stale, error, pollError } = useWorkspace()
  const [tab, show] = useState('Code')
  const [draw, initDraw] = useState(false)
  const [files, toggle] = useState(() => window.innerWidth > 650)
  const [pinned, pin] = useState(() => window.innerWidth > 830)
  const [output, expand] = useState(true)
  const [runError, setRunError] = useState('')
  const [running, setRunning] = useState(false)
  const busy = useRef(false)

  async function run() {
    if (busy.current || !file) return
    busy.current = true
    setRunning(true)
    setRunError('')
    expand(true)
    try {
      await execute()
    } catch (e) {
      setRunError(e.message)
    } finally {
      busy.current = false
      setRunning(false)
    }
  }

  const title = session?.name.slice(16).replaceAll('-', ' ')
  const code = tab === 'Code'
  const status = result?.timedOut ? 'Time limit reached' : result?.code === null ? 'Run interrupted' : 'Exit ' + result?.code
  const previous = stale || runError || running
  let summary = result ? status : ''
  if (runError) summary = result ? 'Previous output' : 'Run failed'
  if (stale) summary = 'Code changed since this run'
  if (running) summary = 'Running…'

  return <div className="app">
    <header>
      <div className="brand"><BrandMark/><span>Implementation Loop</span></div>
      <nav>{['Code', 'Draw', 'Brief'].map(name =>
        <button key={name} aria-pressed={tab === name} onClick={() => {
          if (name === 'Draw') initDraw(true)
          show(name)
        }}><Icon name={name}/>{name}</button>
      )}</nav>
      <div className="actions">
        <Timer/>
        <button className="run" disabled={running || !file} title={'Run ' + (session?.entry || '') + ' (Ctrl/⌘ + Enter)'}
          onClick={() => { show('Code'); run() }}><Icon name="run" size={14}/>{running ? 'Running…' : 'Run'}</button>
      </div>
    </header>
    {error && <div className="warning" role="alert">{error}</div>}
    {pollError && <div className="warning" role="alert">Could not refresh the files. {pollError}</div>}
    <div className="panes" hidden={tab === 'Draw'}>
      <div className="workspace" hidden={!code}>
        {files && <aside>
          <div className="bar">
            <strong>Files</strong>
            <button aria-label="New file" title="New file" disabled={!session} onClick={() => {
              const path = window.prompt('File name or path in an existing folder')?.trim()
              if (path) select(path, true)
            }}><Icon name="plus"/></button>
          </div>
          <div className="tree"><Tree paths={session?.files || []} current={file?.path} select={select}/></div>
          <div className="session">{title}</div>
        </aside>}
        <main>
          <div className="bar">
            <button aria-label="Toggle files" title="Toggle files" aria-expanded={files} onClick={() => toggle(!files)}><Icon name="panel"/></button>
            <FilePath path={file?.path}/>
            {file && <small>{file.dirty ? 'Unsaved' : <><Icon name="done" size={14}/> Saved</>}</small>}
          </div>
          <div className="editor">{file && <Editor active={code} path={file.path} value={file.text} onChange={edit} onRun={run}/>}</div>
          <div className="bar output">
            <button aria-expanded={output} onClick={() => expand(!output)}>
              <Icon name="terminal"/>Output<Icon name="arrow" size={13}/>
            </button>
            <small>{session?.entry}</small>
            <span role="status" className={previous ? 'previous' : result?.code === 0 ? 'success' : 'failure'}>
              {summary}
            </span>
          </div>
          {runError && runError !== error && <div role="alert" className="warning">Could not run the program. {runError}</div>}
          {output && <pre tabIndex={0} aria-label="Program output">{running ? 'Running…' : result ? result.output || 'No output.' :
            <span>Choose Run or press {navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Enter in the editor.</span>}</pre>}
        </main>
      </div>
      <article hidden={code && (!pinned || !session?.brief)} className={code ? 'pinned' : ''} aria-label="Exercise brief">
        <div className="bar">
          <strong>Brief</strong>
          {session?.brief && <button onClick={() => { if (!pinned) show('Code'); pin(!pinned) }}>
            <Icon name="pin"/>{pinned ? 'Unpin' : 'Pin to editor'}
          </button>}
        </div>
        <div className="brief" tabIndex={0}>
          <h1>{title}</h1>
          {session?.brief || 'Ask your interview partner for the exercise brief.'}
        </div>
      </article>
    </div>
    {draw && <div className="drawing" hidden={tab !== 'Draw'}>
      <DrawingBoundary>
        <Suspense fallback="Opening the drawing…"><Drawing active={tab === 'Draw'}/></Suspense>
      </DrawingBoundary>
    </div>}
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)
