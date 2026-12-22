import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { PageHead } from '../ui.jsx'
import { fetchPhotos, humanizeBytes, timeAgo, toast } from '../api.js'
import { filterPhotos, stepLightboxIndex } from '../photoModel.js'
import './PhotosPanel.css'

async function j(res) {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(d.error || res.statusText), { status: res.status })
  return d
}

const uploadOneReq = (file) => {
  const fd = new FormData()
  fd.append('photo', file)
  return fetch('/api/photos/one', { method: 'POST', body: fd }).then(j)
}

const setFavoriteReq = (path, favorite) =>
  fetch('/api/photos/' + encodeURIComponent(path) + '/favorite', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorite })
  }).then(j)

const deletePhotoReq = (path) =>
  fetch('/api/photos?path=' + encodeURIComponent(path), { method: 'DELETE' }).then(j)

const bulkDeleteReq = (paths) =>
  fetch('/api/photos/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths })
  }).then(j)

const PHOTOS_ARCHIVE_URL = '/api/photos/archive'

export default function PhotosPanel() {
  const [photos, setPhotos] = useState(null)
  const [filter, setFilter] = useState('all') // 'all' | 'favorites'
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState('')
  const [dragging, setDragging] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [confirmBulk, setConfirmBulk] = useState(false)
  const [confirmOne, setConfirmOne] = useState(null) // photo path awaiting confirm
  const [deleting, setDeleting] = useState(false)
  const [lightboxPath, setLightboxPath] = useState(null)
  const inputRef = useRef(null)
  const mountedRef = useRef(true)

  const load = useCallback(async () => {
    try {
      const list = await fetchPhotos()
      if (!mountedRef.current) return
      setPhotos(Array.isArray(list) ? list : [])
    } catch (err) {
      if (!mountedRef.current) return
      setPhotos([])
      toast(err && err.message ? err.message : 'Could not load photos. Check the server and try again.', 'err')
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    load()
    return () => {
      mountedRef.current = false
    }
  }, [load])

  const uploadFiles = useCallback(
    async (files) => {
      const imgs = Array.from(files || []).filter(
        (f) => !f.type || f.type.startsWith('image/')
      )
      if (!imgs.length) {
        toast('Pick image files to upload to your vault.', 'info')
        return
      }
      setUploading(true)
      let ok = 0
      let dup = 0
      let failed = 0
      let firstErr = ''
      for (let i = 0; i < imgs.length; i++) {
        if (mountedRef.current) setProgress('Uploading ' + (i + 1) + '/' + imgs.length)
        try {
          const r = await uploadOneReq(imgs[i])
          if (r && r.duplicate) dup++
          else ok++
        } catch (err) {
          failed++
          if (!firstErr) firstErr = err && err.message ? err.message : ''
        }
      }
      if (mountedRef.current) {
        setUploading(false)
        setProgress('')
      }
      if (ok) {
        toast(
          ok + (ok === 1 ? ' photo uploaded' : ' photos uploaded') + (dup ? ' · ' + dup + ' duplicates skipped' : ''),
          'ok'
        )
      } else if (dup) {
        toast(dup === 1 ? '1 duplicate skipped' : dup + ' duplicates skipped', 'info')
      }
      if (failed) {
        toast(
          (failed === 1 ? '1 upload failed' : failed + ' uploads failed') + (firstErr ? ': ' + firstErr : ''),
          'err'
        )
      }
      load()
    },
    [load]
  )

  const onPick = async (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) return
    await uploadFiles(files)
  }

  const onDeleteConfirmed = async (p) => {
    setDeleting(true)
    try {
      await deletePhotoReq(p.path)
      toast('Photo deleted', 'ok')
      setConfirmOne(null)
      if (lightboxPath === p.path) {
        const next = stepLightboxIndex(visiblePhotos, p.path, 1)
        setLightboxPath(next && next.path !== p.path ? next.path : null)
      }
      load()
    } catch (err) {
      toast(err && err.message ? err.message : 'Could not delete the photo.', 'err')
    } finally {
      if (mountedRef.current) setDeleting(false)
    }
  }

  const toggleSel = (path) => {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const exitSelect = () => {
    setSelecting(false)
    setSelected(new Set())
    setConfirmBulk(false)
  }

  const onBulkDelete = async () => {
    const paths = Array.from(selected)
    if (!paths.length) return
    setDeleting(true)
    try {
      const r = await bulkDeleteReq(paths)
      toast(
        r.deleted +
          (r.deleted === 1 ? ' photo deleted' : ' photos deleted') +
          (r.missing && r.missing.length ? ' · ' + r.missing.length + ' already gone' : ''),
        'ok'
      )
      exitSelect()
      load()
    } catch (err) {
      toast(err && err.message ? err.message : 'Could not delete the photos.', 'err')
    } finally {
      if (mountedRef.current) setDeleting(false)
    }
  }

  const toggleFav = async (p) => {
    const next = !p.favorite
    setPhotos((ps) => (ps || []).map((x) => (x.path === p.path ? { ...x, favorite: next } : x)))
    try {
      await setFavoriteReq(p.path, next)
    } catch (err) {
      if (!mountedRef.current) return
      setPhotos((ps) => (ps || []).map((x) => (x.path === p.path ? { ...x, favorite: !next } : x)))
      toast(err && err.message ? err.message : 'Could not update the favorite.', 'err')
    }
  }

  // Android native picker bridge
  const native =
    typeof window !== 'undefined' && window.MittiCloud && window.MittiCloud.pickPhotos
      ? window.MittiCloud
      : null

  const startPick = () => {
    if (native) {
      setUploading(true)
      native.pickPhotos()
    } else if (inputRef.current) {
      inputRef.current.click()
    }
  }

  useEffect(() => {
    window.onNativePhotosDone = (json) => {
      let r = null
      try {
        r = JSON.parse(json)
      } catch {
        r = null
      }
      if (mountedRef.current) setUploading(false)
      if (!r) return
      if (Array.isArray(r.uploaded)) {
        toast(r.uploaded.length === 1 ? '1 photo uploaded' : r.uploaded.length + ' photos uploaded', 'ok')
      } else if (r.error) {
        toast(r.error, 'err')
      }
      load()
    }
    return () => {
      delete window.onNativePhotosDone
    }
  }, [load])

  const allCount = photos ? photos.length : 0
  const favCount = useMemo(
    () => (photos ? photos.filter((p) => Boolean(p.favorite)).length : 0),
    [photos]
  )
  const visiblePhotos = useMemo(() => filterPhotos(photos, filter), [photos, filter])
  const lightboxPhoto = useMemo(
    () => (lightboxPath ? visiblePhotos.find((p) => p.path === lightboxPath) || null : null),
    [visiblePhotos, lightboxPath]
  )

  useEffect(() => {
    if (!lightboxPhoto) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setLightboxPath(null)
        setConfirmOne(null)
      } else if (e.key === 'ArrowRight') {
        const next = stepLightboxIndex(visiblePhotos, lightboxPhoto.path, 1)
        if (next) setLightboxPath(next.path)
        setConfirmOne(null)
      } else if (e.key === 'ArrowLeft') {
        const prev = stepLightboxIndex(visiblePhotos, lightboxPhoto.path, -1)
        if (prev) setLightboxPath(prev.path)
        setConfirmOne(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxPhoto, visiblePhotos])

  const toggleAll = () => {
    setSelected((s) =>
      s.size === visiblePhotos.length ? new Set() : new Set(visiblePhotos.map((p) => p.path))
    )
  }

  return (
    <div
      className={'ph-panel' + (selecting ? ' ph-selecting' : '') + (dragging ? ' drop-active' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (!dragging) setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          uploadFiles(e.dataTransfer.files)
        }
      }}
    >
      <PageHead
        index="02"
        eyebrow="Photos"
        title="Photo Vault"
        sub="Private photos stored only on this device. Duplicates are skipped automatically and you can export as a ZIP."
        actions={
          photos && (
            <div className="segmented" role="tablist" aria-label="Filter photos">
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'all'}
                className={filter === 'all' ? 'on' : ''}
                onClick={() => setFilter('all')}
              >
                All ({allCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'favorites'}
                className={filter === 'favorites' ? 'on' : ''}
                onClick={() => setFilter('favorites')}
              >
                Favorites ({favCount})
              </button>
            </div>
          )
        }
      />

      <div className="ph-toolbar card">
        <div className="ph-actions">
          <button className="btn btn-primary" onClick={startPick} disabled={uploading || selecting}>
            {uploading ? <span className="spin" aria-hidden="true" /> : <Icon name="upload" size={16} />}
            {uploading ? 'Uploading…' : 'Upload Photos'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={onPick}
            tabIndex={-1}
            aria-hidden="true"
          />
          {uploading && progress ? <span className="ph-progress">{progress}</span> : null}
          <button className="btn" onClick={load} disabled={uploading || selecting}>
            <Icon name="refresh" size={16} />
            Refresh
          </button>
          {allCount > 0 && (
            <a className="btn" href={PHOTOS_ARCHIVE_URL}>
              <Icon name="download" size={16} />
              Download all
            </a>
          )}
          {visiblePhotos.length > 0 && !selecting && (
            <button className="btn" onClick={() => setSelecting(true)}>
              <Icon name="check" size={16} />
              Select
            </button>
          )}
        </div>
        <span className="ph-drop-hint muted">Drag &amp; drop images anywhere here</span>
      </div>

      {selecting && (
        <div className="ph-selectbar card">
          <span className="ph-sel-count">{selected.size} selected</span>
          <div className="ph-actions">
            <button className="btn btn-sm" onClick={toggleAll} disabled={deleting}>
              {selected.size === visiblePhotos.length ? 'Select none' : 'Select all'}
            </button>
            {confirmBulk ? (
              <button className="btn btn-sm btn-danger" onClick={onBulkDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Confirm delete (' + selected.size + ')'}
              </button>
            ) : (
              <button
                className="btn btn-sm btn-danger"
                onClick={() => setConfirmBulk(true)}
                disabled={!selected.size || deleting}
              >
                <Icon name="trash" size={15} />
                Delete selected
              </button>
            )}
            <button className="btn btn-sm" onClick={exitSelect} disabled={deleting}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {photos === null ? (
        <div className="ph-grid" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="ph-tile card">
              <div className="skeleton ph-sk" />
            </div>
          ))}
        </div>
      ) : allCount === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <Icon name="image" size={24} />
          </div>
          <div className="empty-title">Your photo vault is empty</div>
          <div className="empty-sub">
            Upload photos from your phone or laptop. Duplicates are skipped automatically and files
            stay privately on this device.
          </div>
          <button className="btn" onClick={startPick} disabled={uploading}>
            <Icon name="upload" size={15} /> Upload your first photos
          </button>
        </div>
      ) : visiblePhotos.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <Icon name="star" size={22} />
          </div>
          <div className="empty-title">No favorites yet</div>
          <div className="empty-sub">Tap the star icon on any photo to pin it here.</div>
          <button className="btn" onClick={() => setFilter('all')}>
            Show all photos
          </button>
        </div>
      ) : (
        <div className="ph-grid">
          {visiblePhotos.map((p) => {
            const isSel = selected.has(p.path)
            const awaitingDel = confirmOne === p.path
            return (
              <figure
                key={p.path}
                className={'ph-tile card' + (isSel ? ' is-sel' : '')}
                onClick={
                  selecting
                    ? () => toggleSel(p.path)
                    : () => {
                        setConfirmOne(null)
                        setLightboxPath(p.path)
                      }
                }
              >
                <div className="ph-media">
                  <img src={p.url} alt={p.name} loading="lazy" />
                  {selecting ? (
                    <button
                      type="button"
                      className={'ph-sel' + (isSel ? ' is-sel' : '')}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleSel(p.path)
                      }}
                      aria-label={(isSel ? 'Deselect ' : 'Select ') + p.name}
                      aria-pressed={isSel}
                      title={isSel ? 'Deselect' : 'Select'}
                    >
                      <Icon name="check" size={15} />
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={'ph-star' + (p.favorite ? ' is-fav' : '')}
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleFav(p)
                        }}
                        aria-label={(p.favorite ? 'Remove from favorites: ' : 'Add to favorites: ') + p.name}
                        aria-pressed={Boolean(p.favorite)}
                        title={p.favorite ? 'Remove from favorites' : 'Add to favorites'}
                      >
                        <Icon name="star" size={15} />
                      </button>
                      {awaitingDel ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger ph-del-confirm"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteConfirmed(p)
                          }}
                          disabled={deleting}
                        >
                          Sure?
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn iconbtn btn-danger ph-del"
                          onClick={(e) => {
                            e.stopPropagation()
                            setConfirmOne(p.path)
                          }}
                          aria-label={'Delete ' + p.name}
                          title="Delete"
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      )}
                    </>
                  )}
                </div>
                <figcaption className="ph-meta">
                  <span className="ph-name" title={p.name}>
                    {p.name}
                  </span>
                  <span className="ph-size muted">{humanizeBytes(p.size)}</span>
                </figcaption>
              </figure>
            )
          })}
        </div>
      )}

      {lightboxPhoto &&
        createPortal(
          <div
            className="ph-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={'Viewing ' + lightboxPhoto.name}
            onClick={() => {
              setLightboxPath(null)
              setConfirmOne(null)
            }}
          >
            <div className="ph-lb-card card" onClick={(e) => e.stopPropagation()}>
              <header className="ph-lb-head">
                <div className="ph-lb-title-wrap">
                  <div className="ph-lb-title">{lightboxPhoto.name}</div>
                  <div className="ph-lb-sub muted">
                    {humanizeBytes(lightboxPhoto.size)}
                    {lightboxPhoto.uploadedAt ? ' · ' + timeAgo(lightboxPhoto.uploadedAt) : ''}
                  </div>
                </div>
                <div className="ph-lb-actions">
                  <button
                    className={'btn btn-sm' + (lightboxPhoto.favorite ? ' chip-accent' : '')}
                    onClick={() => toggleFav(lightboxPhoto)}
                  >
                    <Icon name="star" size={14} />
                    {lightboxPhoto.favorite ? 'Favorited' : 'Favorite'}
                  </button>
                  <a className="btn btn-sm" href={lightboxPhoto.url} download={lightboxPhoto.name}>
                    <Icon name="download" size={14} /> Download
                  </a>
                  {confirmOne === lightboxPhoto.path ? (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => onDeleteConfirmed(lightboxPhoto)}
                      disabled={deleting}
                    >
                      {deleting ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  ) : (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => setConfirmOne(lightboxPhoto.path)}
                    >
                      <Icon name="trash" size={14} /> Delete
                    </button>
                  )}
                  <button
                    className="btn iconbtn"
                    onClick={() => {
                      setLightboxPath(null)
                      setConfirmOne(null)
                    }}
                    aria-label="Close photo viewer"
                  >
                    <Icon name="x" size={16} />
                  </button>
                </div>
              </header>

              <div className="ph-lb-stage">
                {visiblePhotos.length > 1 && (
                  <button
                    className="ph-lb-nav is-prev"
                    onClick={() => {
                      const prev = stepLightboxIndex(visiblePhotos, lightboxPhoto.path, -1)
                      if (prev) setLightboxPath(prev.path)
                      setConfirmOne(null)
                    }}
                    aria-label="Previous photo"
                  >
                    <Icon name="chevronLeft" size={20} />
                  </button>
                )}
                <img src={lightboxPhoto.url} alt={lightboxPhoto.name} />
                {visiblePhotos.length > 1 && (
                  <button
                    className="ph-lb-nav is-next"
                    onClick={() => {
                      const next = stepLightboxIndex(visiblePhotos, lightboxPhoto.path, 1)
                      if (next) setLightboxPath(next.path)
                      setConfirmOne(null)
                    }}
                    aria-label="Next photo"
                  >
                    <Icon name="chevronRight" size={20} />
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
