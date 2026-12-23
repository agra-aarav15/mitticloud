import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { fetchFileContent, saveFileContent, toast } from '../api.js'
import './CodeEditor.css'

export default function CodeEditor({ path, onClose }) {
  const [content, setContent] = useState(null)
  const [error, setError] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const taRef = useRef(null)

  useEffect(() => {
    let alive = true
    setContent(null)
    setError(null)
    setDirty(false)
    setConfirmClose(false)
    fetchFileContent(path)
      .then((d) => {
        if (alive) setContent(d.content ?? '')
      })
      .catch((err) => {
        if (alive) setError(err.message || 'Could not open that file')
      })
    return () => {
      alive = false
    }
  }, [path])

  const save = async () => {
    if (busy || content === null || !dirty) return
    setBusy(true)
    try {
      await saveFileContent(path, content)
      setDirty(false)
      setConfirmClose(false)
      toast('Saved ' + path, 'ok')
    } catch (err) {
      toast(err.message || 'Could not save', 'err')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const close = () => {
    if (dirty && !confirmClose) {
      setConfirmClose(true)
      return
    }
    onClose(Boolean(dirty && content !== null))
  }

  return createPortal(
    <div className="ce-backdrop" role="dialog" aria-modal="true" aria-label={'Edit ' + path}>
      <div className="ce card">
        <header className="ce-head">
          <span className="ce-path" title={path}>
            <Icon name="code" size={15} />
            {path}
          </span>
          <span className="ce-head-actions">
            <button
              className={'btn btn-sm ' + (dirty ? 'btn-primary' : 'btn-ghost')}
              onClick={save}
              disabled={busy || !dirty || content === null}
            >
              {busy ? <span className="spin" aria-hidden="true" /> : null}
              {busy ? 'Saving…' : dirty ? 'Save' : 'Saved'}
            </button>
            <button className="btn iconbtn" onClick={close} aria-label="Close the editor" title="Close">
              <Icon name="x" size={15} />
            </button>
          </span>
        </header>

        {confirmClose && (
          <div className="confirm-bar ce-confirm">
            <span>You have unsaved changes in {path}. Discard and close?</span>
            <div className="confirm-bar-actions">
              <button className="btn btn-sm" onClick={() => setConfirmClose(false)}>
                Keep editing
              </button>
              <button className="btn btn-sm btn-danger" onClick={() => onClose(false)}>
                Discard &amp; close
              </button>
            </div>
          </div>
        )}

        {error ? (
          <div className="ce-error">
            <Icon name="alert" size={18} />
            <span>{error}</span>
            <button className="btn" onClick={() => onClose(false)}>
              Close
            </button>
          </div>
        ) : content === null ? (
          <div className="ce-loading">
            <div className="skeleton ce-sk" />
          </div>
        ) : (
          <textarea
            ref={taRef}
            className="ce-area"
            value={content}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            onChange={(e) => {
              setContent(e.target.value)
              setDirty(true)
              setConfirmClose(false)
            }}
            aria-label={'Editing ' + path}
          />
        )}

        <footer className="ce-foot muted">
          <span>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
          <span>Ctrl+S saves</span>
        </footer>
      </div>
    </div>,
    document.body
  )
}
