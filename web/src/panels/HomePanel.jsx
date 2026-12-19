import React, { useCallback, useEffect, useState } from 'react'
import { Icon } from '../icons.jsx'
import {
  fetchStatus,
  fetchPhotos,
  fetchApps,
  fetchTasks,
  fetchTunnel,
  listFiles,
  copyText,
  humanizeBytes,
  humanizeUptime,
  timeAgo,
  toast
} from '../api.js'
import { useCountUp } from '../useMotion.js'
import {
  buildOnboardingSteps,
  deviceRoleLabel,
  pickPrimaryReach,
  powerSummary
} from '../homeModel.js'
import './HomePanel.css'

export default function HomePanel({ onGoTo }) {
  const [status, setStatus] = useState(null)
  const [statusAt, setStatusAt] = useState(0)
  const [tunnel, setTunnel] = useState(null)
  const [sites, setSites] = useState([])
  const [apps, setApps] = useState([])
  const [photoCount, setPhotoCount] = useState(0)
  const [fileCount, setFileCount] = useState(0)
  const [taskCount, setTaskCount] = useState(0)
  const [lastSite, setLastSite] = useState(null)
  const [, setTick] = useState(0)

  const photoN = useCountUp(photoCount)
  const hostedN = useCountUp(sites.length + apps.length)

  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [])

  const load = useCallback(async () => {
    const [stRes, tunRes, sitesRes, appsRes, photosRes, filesRes, tasksRes] = await Promise.allSettled([
      fetchStatus(),
      fetchTunnel(),
      fetch('/api/sites').then((r) => r.json()),
      fetchApps(),
      fetchPhotos(),
      listFiles(''),
      fetchTasks()
    ])

    if (stRes.status === 'fulfilled') {
      setStatus(stRes.value)
      setStatusAt(Date.now())
    }
    if (tunRes.status === 'fulfilled') setTunnel(tunRes.value)
    if (sitesRes.status === 'fulfilled') {
      const siteList = sitesRes.value.sites || []
      setSites(siteList)
      if (siteList.length) {
        const newest = siteList
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0]
        setLastSite(newest)
      }
    }
    if (appsRes.status === 'fulfilled') {
      setApps(Array.isArray(appsRes.value) ? appsRes.value : [])
    }
    if (photosRes.status === 'fulfilled') {
      setPhotoCount(Array.isArray(photosRes.value) ? photosRes.value.length : 0)
    }
    if (filesRes.status === 'fulfilled') {
      const entries = filesRes.value && Array.isArray(filesRes.value.entries) ? filesRes.value.entries : []
      setFileCount(entries.length)
    }
    if (tasksRes.status === 'fulfilled') {
      setTaskCount(Array.isArray(tasksRes.value) ? tasksRes.value.length : 0)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const battery = status && status.battery
  const storage = status && status.storage
  const uptimeSec = status
    ? Math.max(0, (status.uptimeSec || 0) + Math.floor((Date.now() - statusAt) / 1000))
    : 0
  const runningApps = apps.filter((a) => a.state === 'running').length
  const reach = pickPrimaryReach({
    status,
    tunnel,
    origin: typeof window !== 'undefined' ? window.location.origin : ''
  })

  const steps = buildOnboardingSteps({
    reach,
    photoCount,
    fileCount,
    siteCount: sites.length,
    appCount: apps.length,
    taskCount
  })
  const doneCount = steps.filter((s) => s.done).length
  const nextStep = steps.find((s) => !s.done) || null

  const copyReach = async () => {
    if (!reach) return
    const ok = await copyText(reach.url)
    toast(ok ? 'Cloud URL copied' : "Couldn't copy — copy it manually: " + reach.url, ok ? 'ok' : 'info')
  }

  return (
    <div className="hm-panel">
      {/* 1. Purpose Hero: what it is, what you get, live vitals, and reach link */}
      <section className="hm-hero card">
        <div className="hm-hero-top">
          <div className="hm-hero-copy">
            <div className="hm-eyebrow">
              <span className="chip chip-accent">
                <span className="livedot" aria-hidden="true" />
                {status ? deviceRoleLabel(status.device) : 'Running locally'}
              </span>
              <span className="hm-eyebrow-note muted">Zero subscriptions · Your hardware</span>
            </div>
            <h1 className="hm-title">Your device is your private cloud.</h1>
            <p className="hm-lede">
              Back up photos, manage files, host websites or Node apps, and connect over SSH —
              everything stays on this device and opens from any browser on your network.
            </p>
          </div>

          <div className="hm-hero-cta">
            {nextStep ? (
              <button className="btn btn-primary" onClick={() => onGoTo(nextStep.tab)}>
                <span>Next: {nextStep.title}</span>
                <Icon name="arrowRight" size={15} />
              </button>
            ) : (
              <button className="btn btn-primary" onClick={() => onGoTo('host')}>
                <Icon name="globe" size={15} />
                <span>Host a project</span>
              </button>
            )}
            <button className="btn" onClick={() => onGoTo('status')}>
              <Icon name="gauge" size={15} />
              <span>System status</span>
            </button>
          </div>
        </div>

        {/* Live vitals strip */}
        <div className="hm-vitals">
          <div className="hm-vital">
            <span className="hm-vital-label muted">Uptime</span>
            <span className="hm-vital-val">{status ? humanizeUptime(uptimeSec) : '—'}</span>
          </div>
          <div className="hm-vital">
            <span className="hm-vital-label muted">Power</span>
            <span className="hm-vital-val">{powerSummary(battery)}</span>
          </div>
          <div className="hm-vital">
            <span className="hm-vital-label muted">Free storage</span>
            <span className="hm-vital-val">
              {storage && storage.free != null ? humanizeBytes(storage.free) : '—'}
            </span>
          </div>
          <div className="hm-vital">
            <span className="hm-vital-label muted">Live hosted</span>
            <span className="hm-vital-val">
              {sites.length} {sites.length === 1 ? 'site' : 'sites'}
              {runningApps > 0 ? ' · ' + runningApps + ' running' : ''}
            </span>
          </div>
        </div>

        {/* Primary reach URL right on the first screen */}
        {reach && (
          <div className="hm-reach">
            <div className="hm-reach-left">
              <span className="chip chip-ok">{reach.label}</span>
              <span className="hm-reach-hint muted">Open this cloud on another device:</span>
              <code className="hm-reach-url">{reach.url}</code>
            </div>
            <div className="hm-reach-actions">
              <button className="btn btn-sm" onClick={copyReach}>
                <Icon name="copy" size={14} /> Copy link
              </button>
              <button className="btn btn-sm" onClick={() => onGoTo('remote')}>
                Remote &amp; SSH <Icon name="arrowRight" size={13} />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Four core capabilities — clear value, live metrics, direct doors */}
      <section className="hm-section" aria-label="Cloud capabilities">
        <div className="hm-section-head">
          <h2 className="hm-section-title">What you can do here</h2>
          <span className="muted hm-section-sub">Pick a workspace to get started</span>
        </div>

        <div className="hm-tiles">
          <button className="hm-tile card" onClick={() => onGoTo('photos')}>
            <div className="hm-tile-top">
              <span className="hm-tile-icon is-clay">
                <Icon name="image" size={20} />
              </span>
              <span className="chip">{photoN} {photoCount === 1 ? 'photo' : 'photos'}</span>
            </div>
            <div className="hm-tile-body">
              <span className="hm-tile-name">Photo Vault</span>
              <span className="hm-tile-desc muted">
                Private photo backup with duplicate skipping, favorites, and lightbox viewer.
              </span>
            </div>
            <span className="hm-tile-cta">
              Open Photos <Icon name="arrowRight" size={14} />
            </span>
          </button>

          <button className="hm-tile card" onClick={() => onGoTo('files')}>
            <div className="hm-tile-top">
              <span className="hm-tile-icon is-blue">
                <Icon name="folder" size={20} />
              </span>
              <span className="chip">{fileCount} {fileCount === 1 ? 'item' : 'items'} at root</span>
            </div>
            <div className="hm-tile-body">
              <span className="hm-tile-name">File Drive</span>
              <span className="hm-tile-desc muted">
                Upload folders, search files, download ZIPs, and edit code files in-browser.
              </span>
            </div>
            <span className="hm-tile-cta">
              Browse Files <Icon name="arrowRight" size={14} />
            </span>
          </button>

          <button className="hm-tile card" onClick={() => onGoTo('host')}>
            <div className="hm-tile-top">
              <span className="hm-tile-icon is-green">
                <Icon name="globe" size={20} />
              </span>
              <span className={'chip ' + (hostedN > 0 ? 'chip-ok' : '')}>
                {hostedN > 0 ? hostedN + ' hosted' : 'Ready'}
              </span>
            </div>
            <div className="hm-tile-body">
              <span className="hm-tile-name">Sites &amp; App Host</span>
              <span className="hm-tile-desc muted">
                Serve static websites, Next.js or Node backends, and expose a Cloudflare tunnel URL.
              </span>
            </div>
            <span className="hm-tile-cta">
              Host a Project <Icon name="arrowRight" size={14} />
            </span>
          </button>

          <button className="hm-tile card" onClick={() => onGoTo('remote')}>
            <div className="hm-tile-top">
              <span className="hm-tile-icon is-amber">
                <Icon name="terminal" size={20} />
              </span>
              <span className="chip">Wi-Fi · SSH</span>
            </div>
            <div className="hm-tile-body">
              <span className="hm-tile-name">Remote &amp; SSH Door</span>
              <span className="hm-tile-desc muted">
                Pair a laptop, share coding-agent memories, or open an SSH shell for remote tools.
              </span>
            </div>
            <span className="hm-tile-cta">
              Connect Devices <Icon name="arrowRight" size={14} />
            </span>
          </button>
        </div>
      </section>

      {/* 3. First-run clarity + recent work */}
      <div className="hm-bottom-grid">
        <section className="hm-onboard card">
          <div className="hm-onboard-head">
            <div>
              <h2 className="hm-card-title">Quick-start path</h2>
              <p className="hm-card-sub muted">
                {doneCount === steps.length
                  ? 'All core workflows are active on this cloud.'
                  : 'Complete these steps to put your cloud to work.'}
              </p>
            </div>
            <span className={'chip ' + (doneCount === steps.length ? 'chip-ok' : 'chip-accent')}>
              {doneCount}/{steps.length} done
            </span>
          </div>

          <div className="hm-progress-track" aria-hidden="true">
            <div
              className="hm-progress-fill"
              style={{ width: Math.round((doneCount / steps.length) * 100) + '%' }}
            />
          </div>

          <div className="hm-steps-list">
            {steps.map((s) => (
              <div key={s.id} className={'hm-step-item' + (s.done ? ' is-done' : '')}>
                <span className={'hm-step-check' + (s.done ? ' is-done' : '')} aria-hidden="true">
                  {s.done ? <Icon name="check" size={12} /> : null}
                </span>
                <div className="hm-step-copy">
                  <div className="hm-step-title">{s.title}</div>
                  <div className="hm-step-desc muted">{s.desc}</div>
                </div>
                <button className="btn btn-sm" onClick={() => onGoTo(s.tab)}>
                  {s.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </section>

        <div className="hm-side-col">
          {lastSite && (
            <section className="hm-recent card">
              <div className="hm-label muted">Continue where you left off</div>
              <div className="hm-recent-row">
                <div className="hm-recent-info">
                  <span className="hm-recent-name">{lastSite.name}</span>
                  <span className="muted hm-recent-meta">Static site · {timeAgo(lastSite.createdAt)}</span>
                </div>
                <div className="hm-recent-actions">
                  <a
                    className="btn btn-sm btn-primary"
                    href={'/s/' + lastSite.name + '/'}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open <Icon name="external" size={13} />
                  </a>
                  <button className="btn btn-sm" onClick={() => onGoTo('host')}>
                    Manage
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="hm-checklist-card card">
            <div className="hm-label muted">Device setup &amp; guides</div>
            <p className="hm-card-sub muted">
              View the live system checklist (APK, battery protection, Tailscale) and step-by-step
              guides for ZCode/Cursor SSH and Next.js hosting.
            </p>
            <div className="hm-checklist-actions">
              <button className="btn btn-sm" onClick={() => onGoTo('guides')}>
                <Icon name="shield" size={14} /> Open Setup Checklist
              </button>
              <button className="btn btn-sm" onClick={() => onGoTo('status')}>
                <Icon name="bolt" size={14} /> Automations &amp; Backups
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
