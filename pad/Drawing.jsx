import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, serializeAsJSON } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';

const drawingUrl = '/api/drawing';
const saveDelay = 350;
const pollDelay = 1000;

async function requestDrawing(options) {
  const response = await fetch(drawingUrl, { cache: 'no-store', ...options });
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  const error = new Error(body?.error || `The server returned HTTP ${response.status}.`);
  error.status = response.status;
  throw error;
}

async function readDrawing() {
  const response = await requestDrawing();
  const { text } = await response.json();
  if (typeof text !== 'string') throw new Error('The server returned an invalid drawing.');
  return text;
}

function drawingData(text) {
  const data = text ? JSON.parse(text) : { elements: [] };
  if (!Array.isArray(data?.elements) || (data.type && data.type !== 'excalidraw')) {
    throw new Error('The file does not contain an Excalidraw drawing.');
  }
  return {
    elements: data.elements,
    appState: { viewBackgroundColor: '#fff', ...data.appState },
    files: data.files || {},
    scrollToContent: true,
  };
}

function isEditing(api) {
  const state = api?.getAppState();
  return state?.cursorButton === 'down' || state?.editingTextElement || state?.multiElement;
}

export default function Drawing({ active }) {
  const drawing = useRef({
    active: false,
    api: null,
    scene: null,
    diskText: null,
    saved: null,
    current: null,
    timer: null,
    saving: false,
    reading: false,
    conflict: false,
  });
  const [scene, setScene] = useState(null);
  const [issue, setIssue] = useState(null);

  const save = useCallback(async function save() {
    const sync = drawing.current;
    if (sync.saving || sync.conflict || sync.saved === sync.current) return;
    if (sync.active && isEditing(sync.api)) return;

    const text = sync.current;
    sync.saving = true;
    try {
      try {
        await requestDrawing({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, previous: sync.diskText }),
        });
      } catch (error) {
        // A retry can race with a previous request whose response was lost.
        if (error.status !== 409 || await readDrawing() !== text) throw error;
      }
      sync.diskText = text;
      sync.saved = text;
      setIssue(null);
      if (sync.current !== text) {
        clearTimeout(sync.timer);
        sync.timer = setTimeout(save, saveDelay);
      }
    } catch (error) {
      sync.conflict = error.status === 409;
      setIssue(sync.conflict
        ? { kind: 'conflict', message: 'The drawing file changed while you were editing. Your edits are still on this canvas.' }
        : { kind: 'save', message: `Couldn’t save the drawing. ${error.message}` });
    } finally {
      sync.saving = false;
    }
  }, []);

  const refresh = useCallback(async (discard = false) => {
    const sync = drawing.current;
    if (sync.reading || sync.saving || isEditing(sync.api)) return;
    if (!discard && sync.current !== sync.saved) return;
    if (sync.scene && sync.saved === null) return;

    const previous = sync.diskText;
    const current = sync.current;
    const safeToApply = () => sync.diskText === previous && sync.current === current &&
      !sync.saving && !isEditing(sync.api);
    sync.reading = true;
    try {
      const text = await readDrawing();
      if (!safeToApply()) return;
      if (text !== previous || discard) {
        const next = { data: drawingData(text), key: (sync.scene?.key ?? 0) + 1 };
        sync.diskText = text;
        sync.saved = null;
        sync.current = null;
        sync.api = null;
        sync.scene = next;
        setScene(next);
      }
      sync.conflict = false;
      setIssue(null);
    } catch (error) {
      if (safeToApply()) {
        setIssue({
          kind: sync.conflict ? 'conflict' : 'load',
          message: `Couldn’t read the drawing file. ${error.message}`,
        });
      }
    } finally {
      sync.reading = false;
    }
  }, []);

  useEffect(() => {
    const sync = drawing.current;
    sync.active = active;

    function syncFile() {
      if (sync.current !== sync.saved) void save();
      else if (active) void refresh();
    }

    syncFile();
    const poll = setInterval(syncFile, pollDelay);
    const frame = active ? requestAnimationFrame(() => sync.api?.refresh()) : null;
    return () => {
      clearInterval(poll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [active, refresh, save]);

  useEffect(() => {
    const sync = drawing.current;
    function protectUnsavedEdits(event) {
      if (sync.current === sync.saved && !sync.saving) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', protectUnsavedEdits);
    return () => {
      clearTimeout(sync.timer);
      window.removeEventListener('beforeunload', protectUnsavedEdits);
    };
  }, []);

  function onChange(elements, appState, files) {
    const sync = drawing.current;
    if (sync.scene !== scene || appState.isLoading) return;

    const text = serializeAsJSON(elements.filter((element) => !element.isDeleted), appState, files, 'local');
    if (sync.saved === null) sync.saved = text;
    if (sync.current === text) return;
    sync.current = text;
    clearTimeout(sync.timer);
    if (text !== sync.saved && !sync.conflict) sync.timer = setTimeout(save, saveDelay);
  }

  function downloadEdits() {
    const url = URL.createObjectURL(new Blob([drawing.current.current], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'drawing-edits.excalidraw';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#fff' }}>
      {scene && (
        <Excalidraw
          key={scene.key}
          initialData={scene.data}
          excalidrawAPI={(api) => { drawing.current.api = api; }}
          onChange={onChange}
          handleKeyboardGlobally={false}
          theme="light"
        />
      )}
      {(issue || !scene) && (
        <div
          role="status"
          style={{
            position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)',
            zIndex: 3, width: 'max-content', maxWidth: 'calc(100% - 32px)', padding: '8px 12px',
            border: '1px solid #ddd', borderRadius: 6, background: '#fff', color: '#27272a',
            font: '13px/1.4 system-ui, sans-serif',
          }}
        >
          {issue?.message || 'Loading drawing…'}
          {(issue?.kind === 'conflict' || issue?.kind === 'save') && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
              <button type="button" onClick={downloadEdits}>Download edits</button>
              {issue.kind === 'conflict' && (
                <button type="button" onClick={() => void refresh(true)}>Discard edits and reload</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
