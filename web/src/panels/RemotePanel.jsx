import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { PageHead } from '../ui.jsx'
import {
  toast,
  timeAgo,
  humanizeBytes,
  tokenHeaders,
  copyText,
  fetchBridgePairing,
  fetchLockStatus,
  shareOrCopy,
  fetchStatus,
  fetchHostLan,
  fetchTunnel,
  fetchRemoteSsh,
  enableRemoteSsh,
  disableRemoteSsh
} from '../api.js'
import './RemotePanel.css'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const BATCH_FILES = 25
const BATCH_BYTES = 40 * 1024 * 1024

async function j(res) {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(d.error || res.statusText), { status: res.status })
  return d
}

const listSessions = () => fetch('/api/bridge/sessions').then(j).then((d) => d.sessions || [])
const createSession = (name) =>
  fetch('/api/bridge/sessions', {
    method: 'POST',
    headers: tokenHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name })
  }).then(j)
const deleteSession = (id) =>
  fetch('/api/bridge/sessions/' + encodeURIComponent(id), { method: 'DELETE', headers: tokenHeaders() }).then(j)
const newChat = (id) =>
  fetch('/api/bridge/sessions/' + encodeURIComponent(id) + '/new-chat', { method: 'POST', headers: tokenHeaders() }).then(j)
const uploadFiles = (id, files) =>
  fetch('/api/bridge/sessions/' + encodeURIComponent(id) + '/files', {
    method: 'POST',
    headers: tokenHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ files })
  }).then(j)
const resumeSession = async (id) => {
  const chat = await fetch('/api/bridge/sessions/' + encodeURIComponent(id) + '/chat').then(j).catch(() => ({ messages: [] }))
  const ctx = await fetch('/api/bridge/sessions/' + encodeURIComponent(id) + '/context')
    .then((r) => (r.ok ? r.text() : ''))
    .catch(() => '')
  const messages = chat.messages || []
  const lines = [ctx || '(no context saved for this session)', '', '--- chat (' + messages.length + ' messages) ---']
  for (const m of messages) lines.push('[' + m.role + '] ' + (m.text || ''))
  return lines.join('\n')
}

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onerror = () => reject(new Error('Could not read ' + file.name))
    r.onload = () => {
      const s = String(r.result)
      resolve(s.slice(s.indexOf(',') + 1))
    }
    r.readAsDataURL(file)
  })
}

function relPath(f) {
  const p = String(f.webkitRelativePath || f.name).replace(/\\/g, '/')
  const parts = p.split('/')
  return (parts.length > 1 ? parts.slice(1) : parts).join('/') || f.name
}

function PairLaptop() {
  const [pair, setPair] = useState(null)
  useEffect(() => {
    let alive = true
    fetchBridgePairing()
      .then((d) => alive && setPair(d))
      .catch(() => alive && setPair(null))
    return () => {
      alive = false
    }
  }, [])
  if (!pair) return null
  return (
    <div className="rp-pair">
      <div className="rp-pair-title">
        <Icon name="terminal" size={14} /> Laptop CLI pairing command
      </div>
      <p className="muted">
        Run this on any laptop with Node.js to push a project folder and coding-agent context into
        a memory below.
      </p>
      <div className="rp-pair-cmd">
        <code>{pair.command}</code>
        <button
          className="btn iconbtn"
          aria-label="Copy the pairing command"
          title="Copy"
          onClick={async () => {
            const ok = await copyText(pair.command)
            toast(ok ? 'Command copied' : "Couldn't copy — select it manually", ok ? 'ok' : 'info')
          }}
        >
          <Icon name="copy" size={14} />
        </button>
      </div>
    </div>
  )
}

function ProjectMemory() {
  const [sessions, setSessions] = useState(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [resumed, setResumed] = useState(null)
  const [confirmId, setConfirmId] = useState(null)
  const [confirmChatId, setConfirmChatId] = useState(null)
  const alive = useRef(true)

  const load = useCallback(() => {
    listSessions()
      .then((s) => alive.current && setSessions(s))
      .catch(() => alive.current && setSessions([]))
  }, [])

  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
    }
  }, [load])

  const create = async () => {
    const n = name.trim()
    if (!n) {
      toast('Give the memory a name first', 'info')
      return
    }
    setBusy(true)
    try {
      await createSession(n)
      toast('Memory created', 'ok')
      setName('')
      load()
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const doUpload = async (e, id) => {
    const picked = Array.from(e.target.files || [])
    e.target.value = ''
    if (!picked.length) return
    const tooBig = picked.filter((f) => f.size > MAX_FILE_BYTES)
    const usable = picked.filter((f) => f.size <= MAX_FILE_BYTES)
    setBusy(true)
    try {
      const batches = []
      let cur = []
      let curBytes = 0
      for (const f of usable) {
        if (cur.length && (cur.length >= BATCH_FILES || curBytes + f.size > BATCH_BYTES)) {
          batches.push(cur)
          cur = []
          curBytes = 0
        }
        cur.push(f)
        curBytes += f.size
      }
      if (cur.length) batches.push(cur)
      let done = 0
      for (const batch of batches) {
        const files = []
        for (const f of batch) files.push({ path: relPath(f), contentBase64: await readAsBase64(f) })
        await uploadFiles(id, files)
        done += batch.length
        setProgress('Uploading ' + done + '/' + usable.length)
      }
      toast(
        'Uploaded ' + usable.length + ' file(s)' + (tooBig.length ? ' — skipped ' + tooBig.length + ' over 5 MB' : ''),
        'ok'
      )
      load()
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const doResume = async (s) => {
    setBusy(true)
    try {
      setProgress('Loading context and chat…')
      const text = await resumeSession(s.id)
      setResumed({ id: s.id, text })
      const copied = await copyText(text)
      toast(
        copied
          ? 'Copied — paste it into your agent'
          : "Couldn't copy — select from the box below",
        copied ? 'ok' : 'info'
      )
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const doNewChat = async (s) => {
    try {
      await newChat(s.id)
      toast('New chat started — context kept', 'ok')
      setConfirmChatId(null)
      load()
    } catch (err) {
      toast(err.message, 'err')
    }
  }

  const doDownload = async (s) => {
    try {
      const ctx = await fetch('/api/bridge/sessions/' + encodeURIComponent(s.id) + '/context')
        .then((r) => (r.ok ? r.text() : ''))
        .catch(() => '')
      const blob = new Blob([ctx || ''], { type: 'text/plain' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = s.name + '-context.txt'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
      toast('Context downloaded', 'ok')
    } catch (err) {
      toast(err.message || 'Could not download the context', 'err')
    }
  }

  const doDelete = async (s) => {
    if (confirmId !== s.id) {
      setConfirmId(s.id)
      setTimeout(() => alive.current && setConfirmId(null), 4000)
      return
    }
    try {
      await deleteSession(s.id)
      toast('Memory deleted', 'ok')
      setConfirmId(null)
      load()
    } catch (err) {
      toast(err.message, 'err')
    }
  }

  return (
    <div className="rp-memory">
      <PairLaptop />
      <div className="rp-actions">
        <input
          className="input"
          placeholder="Name a memory (e.g. my-store)"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create()
          }}
        />
        <button className="btn" disabled={busy} onClick={create}>
          <Icon name="plus" size={15} /> New memory
        </button>
      </div>
      {progress && <div className="rp-progress muted">{progress}</div>}

      {sessions === null ? (
        <div className="rp-card card" aria-hidden="true">
          <div className="skeleton rp-sk-line" style={{ width: 160 }} />
        </div>
      ) : sessions.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <Icon name="link" size={22} />
          </div>
          <div className="empty-title">No project memories yet</div>
          <div className="empty-sub">
            Create one above, then sync a project folder from your laptop with{' '}
            <code>mitti-bridge</code> or upload directly.
          </div>
        </div>
      ) : (
        <div className="rp-cards stag">
          {sessions.map((s) => (
            <section key={s.id} className="rp-card card">
              <div className="rp-card-head">
                <div className="rp-card-title">
                  <span className="rp-name">{s.name}</span>
                  <span className="muted rp-meta">
                    {s.fileCount} files · {humanizeBytes(s.contextBytes)} context · {s.chatCount} chats ·{' '}
                    {timeAgo(s.updatedAt)}
                  </span>
                </div>
                <div className="rp-card-actions">
                  {confirmId === s.id ? (
                    <button className="btn btn-sm btn-danger" onClick={() => doDelete(s)}>
                      Confirm delete
                    </button>
                  ) : (
                    <button
                      className="btn iconbtn btn-danger"
                      aria-label={'Delete ' + s.name}
                      onClick={() => doDelete(s)}
                      title="Delete memory"
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  )}
                </div>
              </div>
              <div className="rp-actions">
                <label className="btn btn-sm">
                  <Icon name="upload" size={14} /> Upload folder
                  <input
                    type="file"
                    className="rp-file"
                    webkitdirectory=""
                    multiple
                    disabled={busy}
                    onChange={(e) => doUpload(e, s.id)}
                  />
                </label>
                <button className="btn btn-sm" disabled={busy} onClick={() => doResume(s)}>
                  <Icon name="copy" size={14} /> Copy context + chat
                </button>
                <button className="btn btn-sm" disabled={busy} onClick={() => doDownload(s)}>
                  <Icon name="download" size={14} /> Download
                </button>
                {confirmChatId === s.id ? (
                  <>
                    <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => doNewChat(s)}>
                      Clear chat (keep context)
                    </button>
                    <button className="btn btn-sm" onClick={() => setConfirmChatId(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button className="btn btn-sm" disabled={busy} onClick={() => setConfirmChatId(s.id)}>
                    <Icon name="file" size={14} /> New chat
                  </button>
                )}
              </div>
              {resumed && resumed.id === s.id && <pre className="rp-pre">{resumed.text}</pre>}
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function Reach({ onGoTo }) {
  const [status, setStatus] = useState(null)
  const [tunnel, setTunnel] = useState(null)
  const [lan, setLan] = useState(null)
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    let alive = true
    let pending = 3
    const one = (p, set) => {
      p.then((d) => alive && set(d)).catch(() => {}).finally(() => {
        if (alive && --pending === 0) setSettled(true)
      })
    }
    one(fetchStatus(), setStatus)
    one(fetchTunnel(), setTunnel)
    one(fetchHostLan(), setLan)
    return () => {
      alive = false
    }
  }, [])

  const rows = []
  const ts = status && status.tailscale
  // Labels name which door the URL belongs to, so they stay calm monochrome.
  if (ts && ts.running && ts.dnsName) rows.push({ label: 'Tailscale', url: 'https://' + ts.dnsName, tone: '' })
  if (tunnel && tunnel.running && tunnel.url) rows.push({ label: 'Cloudflare Tunnel', url: tunnel.url, tone: '' })
  const lanUrls = (lan && lan.urls) || (status && status.device && status.device.lanUrls) || []
  for (const u of lanUrls) {
    if (u && !rows.some((r) => r.url === u)) rows.push({ label: 'Same Wi-Fi', url: u, tone: '' })
  }

  const copy = async (url) => {
    const ok = await copyText(url)
    toast(ok ? 'Address copied' : "Couldn't copy — select it manually", ok ? 'ok' : 'info')
  }
  const share = async (url) => {
    const r = await shareOrCopy(url, 'MittiCloud')
    if (r === 'copied') toast('Address copied', 'ok')
    else if (r === 'failed') toast("Couldn't share or copy — long-press the link instead", 'err')
  }

  return (
    <div className="rp-reach">
      {rows.length > 0 && (
        <div className="rp-list">
          {rows.map((r) => (
            <div key={r.url} className="rp-list-row">
              <div className="rp-reach-meta">
                <span className="chip" style={{ alignSelf: 'flex-start' }}>
                  {r.label}
                </span>
                <a className="rp-reach-url" href={r.url} target="_blank" rel="noreferrer">
                  {r.url}
                </a>
              </div>
              <div className="rp-reach-actions">
                <button
                  className="btn iconbtn"
                  aria-label={'Copy the ' + r.label + ' address'}
                  title="Copy"
                  onClick={() => copy(r.url)}
                >
                  <Icon name="copy" size={14} />
                </button>
                <button
                  className="btn iconbtn"
                  aria-label={'Share the ' + r.label + ' address'}
                  title="Share"
                  onClick={() => share(r.url)}
                >
                  <Icon name="share" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!settled && rows.length === 0 && (
        <div className="rp-card card" aria-hidden="true">
          <div className="skeleton rp-sk-line" style={{ width: 200 }} />
        </div>
      )}

      {settled && rows.length === 0 && (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <Icon name="wifi" size={22} />
          </div>
          <div className="empty-title">Local only right now</div>
          <div className="empty-sub">
            Connect this device to Wi-Fi, Tailscale, or start a Cloudflare tunnel to reach it from
            other devices.
          </div>
        </div>
      )}

      {!(tunnel && tunnel.running) && (
        <div className="rp-tunnel-hint">
          <span className="muted">Need access outside your Wi-Fi?</span>
          <button className="btn btn-sm" onClick={() => onGoTo && onGoTo('host')}>
            <Icon name="cloud" size={14} /> Open Tunnel in Projects
          </button>
        </div>
      )}
    </div>
  )
}

function SshCard({ onGoTo }) {
  const [ssh, setSsh] = useState(null)
  const [lock, setLock] = useState(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)

  const load = useCallback(() => {
    fetchRemoteSsh()
      .then((d) => alive.current && setSsh(d))
      .catch(() => alive.current && setSsh(null))
    fetchLockStatus()
      .then((d) => alive.current && setLock(d))
      .catch(() => alive.current && setLock(null))
  }, [])

  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
    }
  }, [load])

  const toggle = async () => {
    setBusy(true)
    try {
      if (ssh && ssh.enabled) {
        await disableRemoteSsh()
        toast('SSH is off', 'ok')
      } else {
        await enableRemoteSsh(true)
        toast('SSH is on', 'ok')
      }
      load()
    } catch (err) {
      toast(err.message || 'Could not change SSH', 'err')
    } finally {
      setBusy(false)
    }
  }

  const copy = async (value, label) => {
    const ok = await copyText(String(value))
    toast(ok ? label + ' copied' : "Couldn't copy — select it manually", ok ? 'ok' : 'info')
  }

  if (!ssh) return null
  const hasPassword = Boolean(lock && lock.locked)
  const fields = [
    { label: 'Host', value: ssh.host, copyable: true },
    { label: 'Port', value: ssh.port, copyable: true },
    { label: 'Username', value: ssh.username, copyable: true },
    {
      label: 'Password',
      value: hasPassword ? 'Configured (your MittiCloud SSH password)' : 'Not set yet',
      copyable: false
    }
  ]

  return (
    <div className="rp-surface">
      <div className="rp-ssh-head">
        <div className="rp-ssh-status">
          <span className={'chip ' + (ssh.enabled ? 'chip-ok' : '')}>
            {ssh.enabled ? 'Listening on :' + ssh.port : 'SSH Off'}
          </span>
          {lock && (
            <span className={'chip ' + (hasPassword ? 'chip-ok' : 'chip-warn')}>
              {hasPassword ? 'SSH password set' : 'No SSH password'}
            </span>
          )}
        </div>
        <div className="rp-reach-actions">
          <button className={'btn btn-sm' + (ssh.enabled ? '' : ' btn-primary')} onClick={toggle} disabled={busy}>
            {busy ? <span className="spin" aria-hidden="true" /> : null}
            {ssh.enabled ? 'Turn SSH off' : 'Turn SSH on'}
          </button>
          <button className="btn btn-sm" onClick={load}>
            Check
          </button>
        </div>
      </div>

      <p className="muted rp-note rp-ssh-note">
        Interactive SSH shell works for plain clients and ZCode/Cursor (runs with this device&apos;s
        Node). SFTP mounts the vault read-only so remote clients cannot overwrite local data.
      </p>

      <div className="rp-ssh-fields">
        {fields.map((f) => (
          <div key={f.label} className="rp-ssh-field">
            <span className="rp-ssh-key muted">{f.label}</span>
            <code className="rp-ssh-val">{String(f.value)}</code>
            {f.copyable ? (
              <button
                className="btn iconbtn"
                aria-label={'Copy ' + f.label}
                title="Copy"
                onClick={() => copy(f.value, f.label)}
              >
                <Icon name="copy" size={14} />
              </button>
            ) : !hasPassword && onGoTo ? (
              <button className="btn btn-sm" onClick={() => onGoTo('status')}>
                Set password
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}

export default function RemotePanel({ onGoTo }) {
  return (
    <div className="rp-panel">
      <PageHead
        index="04"
        eyebrow="Remote"
        title="Remote & SSH"
        sub="Reach this cloud from other devices, open an SSH door, or sync coding-agent memories."
      />

      <section className="rp-step-block">
        <div className="rp-step-head">
          <span className="rp-step-no">1</span>
          <div>
            <div className="rp-name">Reach this cloud from another device</div>
            <div className="muted rp-note">Open any URL below on the same Wi-Fi, Tailscale, or tunnel.</div>
          </div>
        </div>
        <Reach onGoTo={onGoTo} />
      </section>

      <section className="rp-step-block">
        <div className="rp-step-head">
          <span className="rp-step-no">2</span>
          <div>
            <div className="rp-name">Connect via SSH (plain clients, ZCode &amp; Cursor)</div>
            <div className="muted rp-note">Turn on the SSH door and use the credentials below.</div>
          </div>
        </div>
        <SshCard onGoTo={onGoTo} />
        <div>
          <button className="btn btn-sm btn-ghost" onClick={() => onGoTo && onGoTo('guides')}>
            <Icon name="shield" size={14} /> Read SSH &amp; ZCode guide
          </button>
        </div>
      </section>

      <section className="rp-step-block">
        <div className="rp-step-head">
          <span className="rp-step-no">3</span>
          <div>
            <div className="rp-name">Sync project memory (mitti-bridge)</div>
            <div className="muted rp-note">
              Store project folders and coding-agent context here so you can resume from any device.
            </div>
          </div>
        </div>
        <ProjectMemory />
      </section>
    </div>
  )
}
