import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { toast, humanizeBytes, fetchSiteTree, fetchSiteFile, saveSiteFile } from '../api.js'
import './CodeEditor.css'
import './SiteEditor.css'

const NAME_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

// Edit a hosted static site from the browser: pick a text file, change it,
// save it. The live link serves the new file at once and the deploy log
// records the edit. A phone with this open needs no laptop at all.
export default function SiteEditor({ site, onClose }) {
  const [files, setFiles] = useState(null)
  const [path, setPath] = useState('')
  const [content, setContent] = useState(null)
  const [error, setError] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [savedOnce, setSavedOnce] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newErr, setNewErr] = useState('')

  const loadTree = useCallback(async () => {
    const list = await fetchSiteTree(site)
    setFiles(list)
    return list
  }, [site])

  const openFile = useCallback(
    async (rel, { force = false } = {}) => {
      if (!force && dirty && rel !== path) {
        toast('Save your changes first', 'info')
        return
      }
      setPath(rel)
      setContent(null)
      setError(null)
      setDirty(false)
      setConfirmClose(false)
      try {
        const d = await fetchSiteFile(site, rel)
        setContent(d.content ?? '')
      } catch (err) {
        setError(err.message || 'Could not open that file')
      }
    },
    [site, dirty, path]
  )

  useEffect(() => {
    let alive = true
    loadTree()
      .then((list) => {
        if (!alive) return
        if (list.length === 0) {
          // Empty site: start a new index.html so the first save makes it live.
          setPath('index.html')
          setContent('')
          setDirty(true)
          return
        }
        const first =
          list.find((f) => f.path === 'index.html')?.path ||
          list.find((f) => f.path.endsWith('.html'))?.path ||
          list[0].path
        openFile(first, { force: true })
      })
      .catch((err) => {
        if (alive) setError(err.message || 'Could not read the site files')
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site])

  const save = useCallback(async () => {
    if (busy || content === null || !dirty || !path) return
    setBusy(true)
    try {
      await saveSiteFile(site, path, content)
      setDirty(false)
      setSavedOnce(true)
      setConfirmClose(false)
      toast('Saved ' + path + ' — live now', 'ok')
      const list = await loadTree()
      if (list.length > 0 && !list.some((f) => f.path === path)) {
        // should not happen, but keep the sidebar honest
        setError('Saved, but the file list did not refresh')
      }
    } catch (err) {
      toast(err.message || 'Could not save', 'err')
    } finally {
      setBusy(false)
    }
  }, [busy, content, dirty, path, site, loadTree])

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save])

  const close = () => {
    if (dirty && !confirmClose) {
      setConfirmClose(true)
      return
    }
    onClose(savedOnce)
  }

  const createFile = (e) => {
    e.preventDefault()
    const name = newName.trim().replace(/^\/+/, '').replace(/\\/g, '/')
    if (!name) {
      setNewErr('Type a file name, like about.html')
      return
    }
    if (name.split('/').some((s) => s === '' || s === '.' || s === '..') || !NAME_RE.test(name)) {
      setNewErr('Use letters, digits, dots, dashes and slashes only (no ..)')
      return
    }
    setNewErr('')
    setNewOpen(false)
    setNewName('')
    const exists = (files || []).some((f) => f.path === name)
    if (exists) {
      openFile(name)
      return
    }
    if (dirty && !window.confirm('Discard unsaved changes in ' + path + '?')) return
    setPath(name)
    setContent('')
    setError(null)
    setDirty(true)
    setConfirmClose(false)
  }

  return createPortal(
    <div className="ce-backdrop" role="dialog" aria-modal="true" aria-label={'Edit site ' + site}>
      <div className="ce se">
        <header className="ce-head">
          <span className="ce-path" title={site + '/' + path}>
            <Icon name="code" size={15} />
            <span className="se-site">{site}</span>
            <span className="se-slash">/</span>
            <span>{path || '…'}</span>
            {dirty && <span className="se-dot" aria-label="Unsaved" title="Unsaved changes" />}
          </span>
          <span className="ce-head-actions">
            <button
              className={'btn btn-sm ' + (dirty ? 'btn-primary' : 'btn-ghost')}
              onClick={save}
              disabled={busy || !dirty || content === null || !path}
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

        <div className="se-body">
          <aside className="se-side" aria-label="Site files">
            <div className="se-side-head">
              <span className="mono-label">Files</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setNewOpen((v) => !v)
                  setNewErr('')
                }}
                aria-expanded={newOpen}
              >
                <Icon name="plus" size={13} /> New file
              </button>
            </div>
            {newOpen && (
              <form className="se-new" onSubmit={createFile}>
                <input
                  className="input se-new-input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="about.html"
                  aria-label="New file path"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="submit" className="btn btn-sm btn-primary">
                  Create
                </button>
                {newErr && <div className="se-new-err">{newErr}</div>}
              </form>
            )}
            <div className="se-filelist">
              {files === null && <div className="se-file-empty muted">Reading files…</div>}
              {files && files.length === 0 && (
                <div className="se-file-empty muted">
                  This site has no files yet. Save index.html to make the first page.
                </div>
              )}
              {(files || []).map((f) => (
                <button
                  key={f.path}
                  type="button"
                  className={'se-file' + (f.path === path ? ' is-active' : '')}
                  onClick={() => openFile(f.path)}
                  title={f.path}
                >
                  <span className="se-file-name">{f.path}</span>
                  <span className="se-file-size">{humanizeBytes(f.bytes)}</span>
                </button>
              ))}
              {files && files.length > 0 && !files.some((f) => f.path === path) && path && (
                <button type="button" className="se-file is-active" onClick={() => {}}>
                  <span className="se-file-name">{path}</span>
                  <span className="se-file-size">new</span>
                </button>
              )}
            </div>
          </aside>

          <div className="se-main">
            {error ? (
              <div className="ce-error">
                <Icon name="alert" size={18} />
                <span>{error}</span>
                <button className="btn" onClick={() => openFile('index.html', { force: true })}>
                  Open index.html
                </button>
              </div>
            ) : content === null ? (
              <div className="ce-loading">
                <div className="skeleton ce-sk" />
              </div>
            ) : (
              <textarea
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
          </div>
        </div>

        <footer className="ce-foot muted">
          <span>{dirty ? 'Unsaved changes' : 'Saved — the live link serves this file now'}</span>
          <span>Ctrl+S saves</span>
        </footer>
      </div>
    </div>,
    document.body
  )
}
