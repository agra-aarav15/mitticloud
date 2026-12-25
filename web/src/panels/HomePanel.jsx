import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { SectionHead, EmptyState, SkeletonRows } from '../ui.jsx'
import { useScrollMotion } from '../useMotion.js'
import {
  fetchStatus,
  fetchApps,
  humanizeBytes,
  humanizeUptime,
  timeAgo,
  copyText,
  toast
} from '../api.js'
import { deviceRoleLabel, pickPrimaryReach, powerSummary } from '../homeModel.js'
import './HomePanel.css'

function siteUrl(name) {
  return window.location.origin + '/s/' + name + '/'
}

function appUrl(port) {
  return 'http://' + window.location.hostname + ':' + port
}

function appStateLabel(app) {
  const step = app.deployStep || ''
  if (step === 'waiting') return 'Waiting'
  if (step === 'installing') return 'Installing'
  if (step === 'building') return 'Building'
  if (step === 'starting') return 'Starting'
  if (step.startsWith('failed:')) return 'Failed at ' + step.slice(7)
  if (app.state === 'running') return 'Live'
  if (app.state === 'starting') return 'Starting'
  if (app.state === 'crashed') return 'Crashed'
  return 'Stopped'
}

export default function HomePanel({ onGoTo }) {
  const [status, setStatus] = useState(null)
  const [statusAt, setStatusAt] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [sites, setSites] = useState(null)
  const [apps, setApps] = useState(null)
  const [, setTick] = useState(0)
  const rootRef = useRef(null)
  useScrollMotion(rootRef)

  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [])

  const load = useCallback(async () => {
    const [stRes, sitesRes, appsRes] = await Promise.allSettled([
      fetchStatus(),
      fetch('/api/sites').then((r) => r.json()),
      fetchApps()
    ])
    if (stRes.status === 'fulfilled') {
      setStatus(stRes.value)
      setStatusAt(Date.now())
      setLoadError(false)
    } else {
      setLoadError(true)
    }
    setSites(sitesRes.status === 'fulfilled' ? sitesRes.value.sites || [] : [])
    setApps(appsRes.status === 'fulfilled' && Array.isArray(appsRes.value) ? appsRes.value : [])
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const loading = sites === null || apps === null
  const projects = [
    ...(sites || []).map((s) => ({
      key: 'site-' + s.name,
      name: s.name,
      kind: 'Static site',
      url: siteUrl(s.name),
      live: true,
      chip: 'Live',
      tone: 'chip-ok',
      meta:
        (s.fileCount || 0) +
        (s.fileCount === 1 ? ' file' : ' files') +
        ' · ' +
        humanizeBytes(s.bytes || 0) +
        (s.createdAt ? ' · added ' + timeAgo(s.createdAt) : '')
    })),
    ...(apps || []).map((a) => ({
      key: 'app-' + a.name,
      name: a.name,
      kind: 'Node app',
      url: a.port ? appUrl(a.port) : null,
      live: a.state === 'running',
      chip: appStateLabel(a),
      tone:
        a.state === 'running'
          ? 'chip-ok'
          : a.state === 'crashed' || (a.deployStep || '').startsWith('failed:')
            ? 'chip-danger'
            : '',
      meta:
        (a.fileCount || 0) +
        (a.fileCount === 1 ? ' file' : ' files') +
        ' · ' +
        humanizeBytes(a.bytes || 0) +
        (a.ramMB != null ? ' · ' + a.ramMB + ' MB RAM' : '')
    }))
  ]
  const runningCount = (apps || []).filter((a) => a.state === 'running').length

  const battery = status && status.battery
  const storage = status && status.storage
  const uptimeSec = status
    ? Math.max(0, (status.uptimeSec || 0) + Math.floor((Date.now() - statusAt) / 1000))
    : 0
  const reach = pickPrimaryReach({
    status,
    origin: typeof window !== 'undefined' ? window.location.origin : ''
  })

  const copyReach = async () => {
    if (!reach) return
    const ok = await copyText(reach.url)
    toast(ok ? 'Link copied' : "Couldn't copy — copy it by hand: " + reach.url, ok ? 'ok' : 'info')
  }

  return (
    <div className="hm" ref={rootRef}>
      <div className="hm-scroll-rail" aria-hidden="true" />
      {/* ----- Hero ------------------------------------------------------ */}
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-kicker">
            <span className="hero-dot" aria-hidden="true" />
            <span>MittiCloud</span>
            <span className="hero-kicker-sep" aria-hidden="true" />
            <span>Build from your phone</span>
          </div>

          <h1 className="hero-title">
            <span className="hero-line">
              <span>Build and run web</span>
            </span>
            <span className="hero-line">
              <span>projects from your phone.</span>
            </span>
          </h1>

          <p className="hero-lede">
            Add a folder or a ZIP. MittiCloud builds it and keeps it running on your phone or a
            small server — so you can ship a site or a Node app with no PC, no account and no
            monthly bill.
          </p>

          <div className="hero-cta">
            <button
              className="btn btn-primary btn-lg"
              type="button"
              onClick={() => onGoTo('host')}
            >
              Start a project
              <Icon name="arrowRight" size={16} className="arr" />
            </button>
          </div>

          <ul className="hero-facts" aria-label="This device right now">
            <li>
              <b>{loading ? '—' : runningCount}</b> running now
            </li>
            <li>
              <b>{loading ? '—' : projects.length}</b> {projects.length === 1 ? 'project' : 'projects'}
            </li>
            <li>
              <b>{loading ? '—' : storage && storage.free != null ? humanizeBytes(storage.free) : '—'}</b> free
              storage
            </li>
          </ul>

          <p className="hero-note">
            Free and open source. No sign-in — it runs on this device and your local network,
            on an old Android phone, Termux, or a small VPS.
          </p>
        </div>

        <aside className="hero-side" aria-label="How it works">
          <div className="steps-panel">
            <span className="corner-mark corner-tl" aria-hidden="true" />
            <span className="corner-mark corner-br" aria-hidden="true" />
            <div className="steps-head">
              <span className="mono-label">From folder to live link</span>
              <span className="mono-label steps-idx">01—03</span>
            </div>
            <ol className="hsteps">
              <li>
                <span className="hstep-n">1</span>
                <div>
                  <b>Add your project</b>
                  <span>Pick a folder or drop a ZIP.</span>
                </div>
              </li>
              <li>
                <span className="hstep-n">2</span>
                <div>
                  <b>MittiCloud builds it</b>
                  <span>Static files serve at once. Node apps install and build for you.</span>
                </div>
              </li>
              <li>
                <span className="hstep-n">3</span>
                <div>
                  <b>Open or share the link</b>
                  <span>Use it on Wi-Fi, Tailscale, or a public tunnel.</span>
                </div>
              </li>
            </ol>
          </div>
        </aside>
      </section>

      {loadError && (
        <div className="banner err hm-banner">
          <Icon name="alert" size={16} />
          <span>The server is not answering. Check that MittiCloud is running, then retry.</span>
          <button className="btn btn-sm" type="button" onClick={load}>
            Retry
          </button>
        </div>
      )}

      {/* ----- Projects -------------------------------------------------- */}
      <section className="hm-section" aria-label="Projects">
        <SectionHead
          title="Projects"
          count={loading ? undefined : projects.length}
          aside={
            projects.length > 0 ? (
              <button className="hm-link" type="button" onClick={() => onGoTo('host')}>
                Manage projects <Icon name="arrowRight" size={14} />
              </button>
            ) : null
          }
        />
        {loading ? (
          <SkeletonRows rows={2} height={64} />
        ) : projects.length === 0 ? (
          <EmptyState
            icon="globe"
            title="No projects yet"
            sub="Your projects show up here with their link and status. Use Start a project above to add your first one."
          />
        ) : (
          <div className="proj-list">
            {projects.slice(0, 4).map((p) => (
              <div className="proj-row" key={p.key}>
                <span className={'proj-dot' + (p.live ? ' is-live' : '')} aria-hidden="true" />
                <div className="proj-main">
                  <div className="proj-name-row">
                    <span className="proj-name">{p.name}</span>
                    <span className="chip">{p.kind}</span>
                    <span className={'chip ' + p.tone}>{p.chip}</span>
                  </div>
                  <div className="proj-meta">{p.meta}</div>
                </div>
                <div className="proj-actions">
                  {p.url && (
                    <a
                      className="btn btn-sm"
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      title={'Open ' + p.name}
                    >
                      Open <Icon name="external" size={13} />
                    </a>
                  )}
                  <button
                    className="btn btn-sm btn-ghost"
                    type="button"
                    onClick={() => onGoTo('host')}
                  >
                    Manage
                  </button>
                </div>
              </div>
            ))}
            {projects.length > 4 && (
              <button className="hm-more" type="button" onClick={() => onGoTo('host')}>
                View all {projects.length} projects
                <Icon name="arrowRight" size={14} />
              </button>
            )}
          </div>
        )}
      </section>

      {/* ----- Also on this device --------------------------------------- */}
      <section className="hm-section" aria-label="More in MittiCloud">
        <SectionHead title="Also on this device" note="Private, and only yours" />
        <div className="more-grid">
          <button className="more-tile" type="button" onClick={() => onGoTo('photos')}>
            <span className="more-icon">
              <Icon name="image" size={17} />
            </span>
            <span className="more-copy">
              <b>Photos</b>
              <span>Back up your camera roll without a cloud account.</span>
            </span>
            <Icon name="arrowUpRight" size={15} className="more-arr" />
          </button>
          <button className="more-tile" type="button" onClick={() => onGoTo('files')}>
            <span className="more-icon">
              <Icon name="folder" size={17} />
            </span>
            <span className="more-copy">
              <b>Files</b>
              <span>Keep files on your own drive and edit code in the browser.</span>
            </span>
            <Icon name="arrowUpRight" size={15} className="more-arr" />
          </button>
          <button className="more-tile" type="button" onClick={() => onGoTo('remote')}>
            <span className="more-icon">
              <Icon name="terminal" size={17} />
            </span>
            <span className="more-copy">
              <b>Remote and SSH</b>
              <span>Connect a laptop or a coding agent to this device.</span>
            </span>
            <Icon name="arrowUpRight" size={15} className="more-arr" />
          </button>
        </div>
      </section>

      {/* ----- Quiet status strip ---------------------------------------- */}
      <section className="hm-status" aria-label="Device status">
        <div className="hm-status-item">
          <span className="mono-label">Server</span>
          <span className="hm-status-value">
            {loading ? 'Checking…' : status ? deviceRoleLabel(status.device) : 'Offline'}
          </span>
        </div>
        <div className="hm-status-item">
          <span className="mono-label">Uptime</span>
          <span className="hm-status-value">{loading || !status ? '—' : humanizeUptime(uptimeSec)}</span>
        </div>
        <div className="hm-status-item">
          <span className="mono-label">Power</span>
          <span className="hm-status-value">{loading ? '—' : powerSummary(battery)}</span>
        </div>
        <div className="hm-status-item">
          <span className="mono-label">Free space</span>
          <span className="hm-status-value">
            {loading ? '—' : storage && storage.free != null ? humanizeBytes(storage.free) : '—'}
          </span>
        </div>
        <div className="hm-status-item hm-status-reach">
          <span className="mono-label">Open from another device</span>
          {reach ? (
            <span className="hm-reach">
              <code>{reach.url.replace(/^https?:\/\//, '')}</code>
              <button className="hm-link" type="button" onClick={copyReach}>
                <Icon name="copy" size={13} /> Copy
              </button>
            </span>
          ) : (
            <span className="hm-status-value">Not reachable yet</span>
          )}
        </div>
      </section>

      <button className="hm-manage" type="button" onClick={() => onGoTo('host')}>
        {runningCount > 0
          ? runningCount + (runningCount === 1 ? ' app is running now' : ' apps are running now')
          : 'Manage projects, runs and logs'}{' '}
        <Icon name="arrowRight" size={14} />
      </button>
    </div>
  )
}
