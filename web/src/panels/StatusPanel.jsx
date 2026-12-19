import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { fetchStatus, humanizeBytes, humanizeUptime, toast, fetchDeepHealth, runBackupNow, copyText } from '../api.js'
import AutomationsCard from './AutomationsCard.jsx'
import './StatusPanel.css'

const POLL_MS = 30000

async function jL(res) {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(d.error || res.statusText), { status: res.status })
  return d
}

const lockStatusReq = () => fetch('/api/lock-status').then(jL)

const putLockReq = (token, header) =>
  fetch('/api/lock', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-mitti-token': header || '' },
    body: JSON.stringify({ token })
  }).then(jL)

function CardHead({ icon, label, mocked, light }) {
  return (
    <div className="st-head">
      <span className="st-overline">
        <Icon name={icon} size={13} />
        {label}
      </span>
      <div className="st-head-chips">
        {light && <span className="chip chip-warn">Light mode</span>}
        {mocked && <span className="chip chip-warn">Simulated</span>}
      </div>
    </div>
  )
}

function RingGauge({ level, low, charging, ac, label }) {
  const r = 52
  const c = 2 * Math.PI * r
  const pct = level == null ? 0 : Math.max(0, Math.min(100, level))
  const target = c * (1 - pct / 100)
  const [dash, setDash] = useState(c)

  useEffect(() => {
    const id = requestAnimationFrame(() => setDash(target))
    return () => cancelAnimationFrame(id)
  }, [target])

  const toneClass = low ? 'is-low' : charging || ac ? 'is-ok' : 'is-accent'

  return (
    <svg className="st-ring" viewBox="0 0 120 120" role="img" aria-label={label}>
      <circle className="st-ring-track" cx="60" cy="60" r={r} />
      <circle
        className={'st-ring-fill ' + toneClass}
        cx="60"
        cy="60"
        r={r}
        strokeDasharray={c}
        strokeDashoffset={dash}
        transform="rotate(-90 60 60)"
      />
      <text className="st-ring-num" x="60" y="68" textAnchor="middle">
        {level == null ? '—' : Math.round(pct)}
        {level != null && <tspan className="st-ring-pct">%</tspan>}
      </text>
    </svg>
  )
}

export default function StatusPanel() {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [lock, setLock] = useState(null)
  const [lockMode, setLockMode] = useState(null)
  const [lockTok, setLockTok] = useState('')
  const [lockBusy, setLockBusy] = useState(false)
  const [health, setHealth] = useState(null)
  const [healthBusy, setHealthBusy] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupAt, setBackupAt] = useState(null)
  const mountedRef = useRef(true)

  const runCheck = useCallback(async () => {
    setHealthBusy(true)
    try {
      const d = await fetchDeepHealth()
      if (mountedRef.current) {
        setHealth(d)
        setBackupAt(null)
      }
    } catch (err) {
      if (mountedRef.current) setHealth({ error: err.message || 'unavailable' })
    } finally {
      if (mountedRef.current) setHealthBusy(false)
    }
  }, [])

  const doBackup = async () => {
    setBackupBusy(true)
    try {
      const d = await runBackupNow()
      if (mountedRef.current) setBackupAt(new Date().toLocaleTimeString())
      toast('Backup written to ' + (d.folder || 'data/backups'), 'ok')
    } catch (err) {
      toast(err.message || 'Backup failed', 'err')
    } finally {
      if (mountedRef.current) setBackupBusy(false)
    }
  }

  const load = useCallback(async () => {
    try {
      const d = await fetchStatus()
      if (!mountedRef.current) return true
      setStatus(d)
      setOffline(false)
      return true
    } catch {
      return false
    }
  }, [])

  const loadLock = useCallback(async () => {
    try {
      const d = await lockStatusReq()
      if (mountedRef.current) setLock(d && typeof d.locked === 'boolean' ? d : null)
    } catch {
      if (mountedRef.current) setLock(null)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    ;(async () => {
      const ok = await load()
      if (!mountedRef.current) return
      setLoading(false)
      if (!ok) setOffline(true)
    })()
    loadLock()
    runCheck()

    const timer = setInterval(() => {
      load()
    }, POLL_MS)
    const onVis = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVis)

    return () => {
      mountedRef.current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [load, loadLock, runCheck])

  const anyMocked = Boolean(
    status && ((status.battery && status.battery.mocked) || (status.storage && status.storage.mocked))
  )
  useEffect(() => {
    if (!anyMocked) setDismissed(false)
  }, [anyMocked])

  const refresh = async () => {
    const ok = await load()
    if (!ok && mountedRef.current) setOffline(true)
    loadLock()
  }

  const submitSetLock = async (e) => {
    e.preventDefault()
    const t = lockTok.trim()
    if (!t || lockBusy) return
    setLockBusy(true)
    try {
      await putLockReq(t, t)
      if (!mountedRef.current) return
      toast('SSH password saved', 'ok')
      setLockMode(null)
      setLockTok('')
      await loadLock()
    } catch (err) {
      if (mountedRef.current) toast(err && err.message ? err.message : 'Could not save the password.', 'err')
    } finally {
      if (mountedRef.current) setLockBusy(false)
    }
  }

  const submitClearLock = async (e) => {
    e.preventDefault()
    const t = lockTok.trim()
    if (!t || lockBusy) return
    setLockBusy(true)
    try {
      await putLockReq('', t)
      if (!mountedRef.current) return
      toast('SSH password cleared', 'ok')
      setLockMode(null)
      setLockTok('')
      await loadLock()
    } catch (err) {
      if (mountedRef.current) toast(err && err.message ? err.message : 'Could not clear the password.', 'err')
    } finally {
      if (mountedRef.current) setLockBusy(false)
    }
  }

  const closeLockForm = () => {
    setLockMode(null)
    setLockTok('')
  }

  if (loading) {
    // The head is real from the first frame: the page always names itself, and
    // only the readings it is waiting on are skeletons. A slow first read must
    // never look like an empty app.
    return (
      <div className="st-panel">
        <div className="page-head">
          <div>
            <h1 className="page-title">System Overview</h1>
            <p className="page-sub">Live hardware health, SSH security, backups, and automations.</p>
          </div>
          <div className="skeleton st-sk-btn" aria-hidden="true" />
        </div>
        <div className="st-grid" aria-busy="true" aria-label="Loading system readings">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="st-card card" aria-hidden="true">
              <div className="skeleton st-sk-line" style={{ width: 84 }} />
              <div className="skeleton st-sk-big" style={{ width: 140 }} />
              <div className="skeleton st-sk-line" style={{ width: '70%' }} />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!status) {
    return (
      <div className="st-panel">
        <div className="page-head">
          <div>
            <h1 className="page-title">System Overview</h1>
            <p className="page-sub">Live hardware health, SSH security, backups, and automations.</p>
          </div>
          <button className="btn iconbtn" onClick={refresh} aria-label="Refresh status" title="Refresh">
            <Icon name="refresh" size={16} />
          </button>
        </div>
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <Icon name="wifi" size={22} />
          </div>
          <div className="empty-title">Status unavailable</div>
          <div className="empty-sub">The server did not respond. Check that MittiCloud is running and try again.</div>
          <button className="btn btn-primary" onClick={refresh}>
            Try again
          </button>
        </div>
      </div>
    )
  }

  const battery = status.battery || {}
  const storage = status.storage || {}
  const device = status.device || {}
  const tunnel = status.tunnel || {}
  const level = typeof battery.level === 'number' && Number.isFinite(battery.level) ? battery.level : null
  const low = level != null && level < 20
  const temp =
    typeof battery.temperature === 'number' && Number.isFinite(battery.temperature)
      ? battery.temperature
      : null
  const usedPct =
    typeof storage.usedPct === 'number' && Number.isFinite(storage.usedPct) ? storage.usedPct : null
  const barPct = usedPct == null ? 0 : Math.max(0, Math.min(100, usedPct))

  const DAY_MS = 24 * 3600 * 1000
  let selfRows = null
  if (health && !health.error) {
    const memFree = health.mem && Number.isFinite(health.mem.freeMB) ? health.mem.freeMB : null
    const sites = health.sites && Number.isFinite(health.sites.total) ? health.sites : null
    const backup = health.backup || null
    const fresh = Boolean(backupAt)
    const failed = sites ? (sites.results || []).filter((r) => !r.up) : []
    const backupDays = backup && backup.ageMs != null ? Math.floor(backup.ageMs / DAY_MS) : null
    selfRows = [
      typeof health.vaultWritable === 'boolean' && {
        warn: !health.vaultWritable,
        text: health.vaultWritable ? 'Storage is writable' : 'Storage is read-only'
      },
      memFree != null && {
        warn: memFree < 300,
        text:
          (memFree < 300 ? 'Memory is low — ' : 'Memory looks fine — ') +
          humanizeBytes(memFree * 1024 * 1024) +
          ' free'
      },
      typeof health.dataOk === 'boolean' && {
        warn: !health.dataOk,
        text: health.dataOk ? 'Settings files are healthy' : 'A settings file is broken'
      },
      Boolean(sites && sites.total > 0) && {
        warn: sites.up < sites.total,
        text:
          sites.up === sites.total
            ? sites.total === 1
              ? 'The hosted site is responding'
              : 'All ' + sites.total + ' hosted sites responding'
            : sites.up + ' of ' + sites.total + ' hosted sites responding',
        failed
      },
      Boolean(backup || fresh) && {
        warn: !fresh && (!backup || backup.ageMs == null || backup.ageMs > 7 * DAY_MS),
        text: fresh
          ? 'Backup: just now'
          : backup.ageMs == null
            ? 'No backup yet'
            : backup.ageMs < DAY_MS
              ? 'Backup: today' + (backup.at ? ' ' + new Date(backup.at).toLocaleTimeString() : '')
              : 'Backup: ' + backupDays + (backupDays === 1 ? ' day ago' : ' days ago')
      }
    ].filter(Boolean)
  }
  const selfWarns = selfRows ? selfRows.filter((r) => r.warn).length : 0

  return (
    <div className="st-panel">
      <div className="page-head">
        <div>
          <h1 className="page-title">System Overview</h1>
          <p className="page-sub">Live hardware health, SSH security, backups, and scheduled automations.</p>
        </div>
        <button className="btn btn-sm" onClick={refresh} aria-label="Refresh status" title="Refresh">
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </div>

      {anyMocked && !dismissed && (
        <div className="banner" role="status">
          <Icon name="alert" size={16} />
          <span>
            Running on desktop or simulated hardware — unavailable phone sensors show as “—”, never
            guessed.
          </span>
          <button
            className="btn iconbtn"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss notice"
            title="Dismiss"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {offline && (
        <div className="st-offline" role="status">
          <Icon name="alert" size={15} />
          <span>Can't reach the server — showing the last known values.</span>
        </div>
      )}

      <div className="st-grid">
        <section className="st-card card" aria-label="Battery">
          <CardHead
            icon="bolt"
            label="Power & Battery"
            mocked={battery.mocked}
            light={!battery.charging && battery.present !== false && level != null && level < 30}
          />
          <div className="st-batt">
            <RingGauge
              level={level}
              low={low}
              charging={Boolean(battery.charging)}
              ac={battery.present === false}
              label={
                battery.present === false
                  ? 'No battery — running on AC power'
                  : 'Battery ' +
                    (level == null ? 'unknown' : Math.round(level) + ' percent') +
                    (battery.charging ? ', charging' : '')
              }
            />
            <div className="st-batt-meta">
              <div
                className={
                  'st-batt-state ' +
                  (battery.present === false || battery.charging ? 'is-charging' : 'is-onbatt')
                }
              >
                <Icon name="bolt" size={15} />
                {battery.present === false
                  ? 'AC power'
                  : battery.charging
                    ? 'Charging'
                    : 'On battery'}
              </div>
              {battery.present === false ? (
                <div className="st-batt-temp muted">No battery sensor on this device</div>
              ) : (
                temp != null && <div className="st-batt-temp muted">{temp.toFixed(1)}°C</div>
              )}
            </div>
          </div>
        </section>

        <section className="st-card card" aria-label="Storage">
          <CardHead icon="cloud" label="Storage" mocked={storage.mocked} />
          <div className="st-storage-num">
            {usedPct != null ? Math.round(usedPct) + '%' : '—'}
            <span className="st-storage-cap">used</span>
          </div>
          <div
            className="st-bar"
            {...(usedPct != null
              ? {
                  role: 'progressbar',
                  'aria-label': 'Storage used',
                  'aria-valuemin': 0,
                  'aria-valuemax': 100,
                  'aria-valuenow': Math.round(usedPct)
                }
              : {})}
          >
            <div
              className={'st-bar-fill' + (usedPct != null && usedPct > 85 ? ' is-warn' : '')}
              style={{ width: barPct + '%' }}
            />
          </div>
          <div className="st-storage-label muted">
            {storage.total != null && storage.free != null
              ? humanizeBytes(storage.free) + ' free of ' + humanizeBytes(storage.total)
              : 'Capacity information unavailable'}
          </div>
        </section>

        <section className="st-card card" aria-label="Device">
          <CardHead icon="cpu" label="Device" />
          <div className="st-big">
            {device.embedded ? 'Phone · App' : device.termux ? 'Phone · Termux' : 'This computer'}
          </div>
          <div className="st-kvs">
            <div className="st-kv">
              <span className="muted">Uptime</span>
              <span>{humanizeUptime(status.uptimeSec)}</span>
            </div>
            {device.platform && (
              <div className="st-kv">
                <span className="muted">Platform</span>
                <span>{device.platform}</span>
              </div>
            )}
            {status.version && (
              <div className="st-kv">
                <span className="muted">Version</span>
                <span>v{status.version}</span>
              </div>
            )}
          </div>
        </section>

        <section className="st-card card" aria-label="Access">
          <CardHead icon="wifi" label="Network Access" />
          {status.tailscale && status.tailscale.installed ? (
            status.tailscale.running ? (
              <>
                <div className="st-big">Tailscale Mesh</div>
                <div className="st-hint muted">
                  {status.tailscale.dnsName || 'Private mesh network — reach this server from any device on your tailnet.'}
                </div>
                <div className="st-chips">
                  {status.tailscale.ip && <span className="chip chip-ok">{status.tailscale.ip}</span>}
                  {status.tailscale.dnsName && <span className="chip">{status.tailscale.dnsName}</span>}
                </div>
              </>
            ) : (
              <>
                <div className="st-big">Tailscale installed</div>
                <div className="st-hint muted">The Tailscale daemon is not running right now.</div>
              </>
            )
          ) : (
            <>
              <div className="st-big">Wi-Fi network</div>
              <div className="st-hint muted">
                {tunnel.hint || 'Open a LAN URL below from any device on the same Wi-Fi.'}
              </div>
              <div className="st-chips">
                {(device.lanUrls || []).slice(0, 2).map((u) => (
                  <button
                    key={u}
                    type="button"
                    className="chip st-copy-chip"
                    onClick={async () => {
                      const ok = await copyText(u)
                      toast(ok ? 'URL copied' : u, ok ? 'ok' : 'info')
                    }}
                    title="Copy URL"
                  >
                    {u} <Icon name="copy" size={11} />
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        {lock && (
          <section className="st-card card st-wide" aria-label="Security">
            <CardHead icon="lock" label="SSH password" />
            <div className="st-big">{lock.locked ? 'Password set' : 'No password set'}</div>
            <div className="st-hint muted">
              {lock.locked
                ? 'SSH password login uses this password. The web dashboard stays open on your local network.'
                : 'No SSH password is configured yet — set one here to allow SSH password logins from your laptop or ZCode/Cursor.'}
            </div>
            <div className="st-lockrow">
              <span className={'chip ' + (lock.locked ? 'chip-ok' : 'chip-warn')}>
                {lock.locked ? 'Password configured' : 'None set'}
              </span>
              {lock.locked && lock.source && <span className="chip">via {lock.source}</span>}
              {lockMode === null && (
                <button
                  className={'btn btn-sm ' + (lock.locked ? '' : 'btn-primary')}
                  onClick={() => {
                    setLockMode(lock.locked ? 'clear' : 'set')
                    setLockTok('')
                  }}
                  disabled={lockBusy}
                >
                  <Icon name={lock.locked ? 'unlock' : 'lock'} size={14} />
                  {lock.locked ? 'Clear password' : 'Set SSH password'}
                </button>
              )}
            </div>
            {lockMode === 'set' && (
              <form className="st-lockform" onSubmit={submitSetLock}>
                <input
                  className="input st-lockinput"
                  type="password"
                  value={lockTok}
                  onChange={(e) => setLockTok(e.target.value)}
                  placeholder="New SSH password"
                  aria-label="New SSH password"
                  autoFocus
                  maxLength={200}
                  disabled={lockBusy}
                />
                <button type="button" className="btn btn-sm" onClick={closeLockForm} disabled={lockBusy}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-sm btn-primary" disabled={lockBusy || !lockTok.trim()}>
                  {lockBusy ? 'Saving…' : 'Save password'}
                </button>
              </form>
            )}
            {lockMode === 'clear' && (
              <form className="st-lockform" onSubmit={submitClearLock}>
                <input
                  className="input st-lockinput"
                  type="password"
                  value={lockTok}
                  onChange={(e) => setLockTok(e.target.value)}
                  placeholder="Current SSH password"
                  aria-label="Current SSH password"
                  autoFocus
                  maxLength={200}
                  disabled={lockBusy}
                />
                <button type="button" className="btn btn-sm" onClick={closeLockForm} disabled={lockBusy}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-sm btn-danger" disabled={lockBusy || !lockTok.trim()}>
                  {lockBusy ? 'Clearing…' : 'Clear password'}
                </button>
              </form>
            )}
          </section>
        )}

        <section className="st-card card st-wide" aria-label="Self-check">
          <CardHead icon="gauge" label="Self-check & Backups" />
          {health === null ? (
            <div className="skeleton st-sk-line" style={{ width: 200 }} />
          ) : health.error ? (
            <div className="st-hint muted">
              Couldn't run the self-check — {health.error}.{' '}
              <button className="st-linkbtn" onClick={runCheck}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className="st-big">
                {selfWarns === 0 ? 'All checks healthy' : 'Needs attention (' + selfWarns + ')'}
              </div>
              <div className="st-checks">
                {selfRows.map((row, i) => (
                  <div key={i} className="st-check">
                    <span className={'chip ' + (row.warn ? 'chip-warn' : 'chip-ok')}>
                      {row.warn ? 'Check' : 'OK'}
                    </span>
                    <div className="st-check-body">
                      {row.text}
                      {(row.failed || []).map((r) => (
                        <div key={r.name} className="muted st-check-sub">
                          {r.name} — {r.error ? r.error : 'HTTP ' + r.status}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="st-lockrow">
                <button className="btn btn-sm" onClick={runCheck} disabled={healthBusy}>
                  {healthBusy && <span className="spin" aria-hidden="true" />}
                  {healthBusy ? 'Checking…' : 'Re-check'}
                </button>
                <button className="btn btn-sm btn-primary" onClick={doBackup} disabled={backupBusy}>
                  {backupBusy && <span className="spin" aria-hidden="true" />}
                  <Icon name="download" size={14} />
                  {backupBusy ? 'Backing up…' : 'Backup settings now'}
                </button>
              </div>
            </>
          )}
        </section>

        <AutomationsCard />
      </div>
    </div>
  )
}
