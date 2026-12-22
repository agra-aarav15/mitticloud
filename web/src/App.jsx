import React, { useEffect, useState } from 'react'
import StatusPanel from './panels/StatusPanel.jsx'
import PhotosPanel from './panels/PhotosPanel.jsx'
import FilesPanel from './panels/FilesPanel.jsx'
import HostPanel from './panels/HostPanel.jsx'
import RemotePanel from './panels/RemotePanel.jsx'
import GuidesPanel from './panels/GuidesPanel.jsx'
import HomePanel from './panels/HomePanel.jsx'
import { Icon } from './icons.jsx'
import { fetchStatus, onToast } from './api.js'
import { applyTheme, detectInitialTheme, nextTheme } from './theme.js'
import { deviceRoleLabel } from './homeModel.js'

const TABS = [
  { id: 'home', label: 'Home', icon: 'pot', kbd: '1' },
  { id: 'photos', label: 'Photos', icon: 'image', kbd: '2' },
  { id: 'files', label: 'Files', icon: 'folder', kbd: '3' },
  { id: 'host', label: 'Projects', icon: 'globe', kbd: '4' },
  { id: 'remote', label: 'Remote', icon: 'link', kbd: '5' },
  { id: 'status', label: 'Status', icon: 'gauge', kbd: '6' },
  { id: 'guides', label: 'Guides', icon: 'shield', kbd: '7' }
]

// The phone keeps five slots: four destinations and a sheet with the rest.
const PHONE_TABS = ['home', 'files', 'host', 'photos']

function Toasts() {
  const [items, setItems] = useState([])
  useEffect(
    () =>
      onToast((t) => {
        setItems((xs) => [...xs, t])
        const life = t.type === 'err' ? 9000 : 4000
        setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), life)
      }),
    []
  )
  const dismiss = (id) => setItems((xs) => xs.filter((x) => x.id !== id))
  return (
    <div className="toastwrap" role="status" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          className={'toast ' + (t.type === 'err' ? 'err' : t.type === 'ok' ? 'ok' : '')}
          onClick={() => dismiss(t.id)}
          title="Tap to dismiss"
        >
          {t.msg}
        </div>
      ))}
    </div>
  )
}

const VALID_TABS = TABS.map((t) => t.id)
const tabFromHash = () => {
  const h = window.location.hash.replace('#', '')
  return VALID_TABS.includes(h) ? h : 'home'
}

export default function App() {
  const [tab, setTabState] = useState(tabFromHash)
  const [theme, setTheme] = useState(() => detectInitialTheme())
  const [headerStatus, setHeaderStatus] = useState(null)
  const [serverUp, setServerUp] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)

  const setTab = (id) => {
    setTabState(id)
    setMenuOpen(false)
    window.history.replaceState(null, '', id === 'home' ? '#' : '#' + id)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  useEffect(() => {
    const onHash = () => setTabState(tabFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Number keys jump between sections (desktop convenience, ignored while
  // typing). Escape closes the menu sheet.
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target
      const typing =
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      if (e.key === 'Escape') {
        setMenuOpen(false)
        return
      }
      if (typing) return
      const hit = TABS.find((t) => t.kbd === e.key)
      if (hit) setTab(hit.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    let alive = true
    const poll = () => {
      fetchStatus()
        .then((st) => {
          if (!alive) return
          setHeaderStatus(st)
          setServerUp(true)
        })
        .catch(() => {
          if (alive) setServerUp(false)
        })
    }
    poll()
    const timer = setInterval(poll, 30000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  const roleLabel = headerStatus ? deviceRoleLabel(headerStatus.device) : 'Personal cloud'
  const version = headerStatus && headerStatus.version ? 'v' + headerStatus.version : ''
  const activeTab = TABS.find((t) => t.id === tab)

  const goHome = () => setTab('home')

  const Brand = ({ compact }) => (
    <button type="button" className="brand" onClick={goHome} aria-label="MittiCloud Home">
      <span className="brandmark">
        <Icon name="pot" size={compact ? 17 : 18} />
      </span>
      <span>
        <span className="brandname-row">
          <span className="brandname">MittiCloud</span>
          {version && !compact && <span className="rail-version">{version}</span>}
        </span>
        {!compact && <span className="tagline">Build from your phone</span>}
      </span>
    </button>
  )

  return (
    <>
      <div className="shell">
        <div className="shell-body">
          <aside className="rail">
            <Brand />
            <nav className="rail-nav" aria-label="Sections">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={'rail-link' + (tab === t.id ? ' active' : '')}
                  onClick={() => setTab(t.id)}
                  aria-current={tab === t.id ? 'page' : undefined}
                >
                  <Icon name={t.icon} size={16} />
                  <span>{t.label}</span>
                  <span className="kbd">{t.kbd}</span>
                </button>
              ))}
            </nav>
            <div className="rail-foot">
              <button
                type="button"
                className={'status-pill ' + (serverUp ? 'is-live' : 'is-off')}
                onClick={() => setTab('status')}
                title={serverUp ? 'Server online — open Status' : 'Server unreachable'}
                style={{ alignSelf: 'flex-start' }}
              >
                <span className="livedot" aria-hidden="true" />
                <span>{serverUp ? roleLabel : 'Offline'}</span>
              </button>
              <div className="rail-actions">
                <span className="mono-label">Theme</span>
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setTheme((cur) => nextTheme(cur))}
                  aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                  title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
                >
                  <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
                </button>
              </div>
            </div>
          </aside>

          <div className="content">
            <header className="mobilebar">
              <Brand compact />
              <div className="mobilebar-actions">
                <button
                  type="button"
                  className={'status-pill ' + (serverUp ? 'is-live' : 'is-off')}
                  onClick={() => setTab('status')}
                  aria-label={serverUp ? 'Online — open Status' : 'Offline'}
                >
                  <span className="livedot" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setTheme((cur) => nextTheme(cur))}
                  aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                >
                  <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
                </button>
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={() => setMenuOpen(true)}
                  aria-label="Open menu"
                  aria-expanded={menuOpen}
                >
                  <Icon name="menu" size={16} />
                </button>
              </div>
            </header>

            <main className="main" role="tabpanel" aria-label={activeTab ? activeTab.label : 'Home'}>
              <div className="page" key={tab}>
                {tab === 'home' && <HomePanel onGoTo={setTab} />}
                {tab === 'photos' && <PhotosPanel />}
                {tab === 'files' && <FilesPanel />}
                {tab === 'host' && <HostPanel />}
                {tab === 'remote' && <RemotePanel onGoTo={setTab} />}
                {tab === 'status' && <StatusPanel />}
                {tab === 'guides' && <GuidesPanel onGoTo={setTab} />}
              </div>
            </main>

            <footer className="foot">
              <span>MittiCloud · free &amp; open source · AGPL-3.0</span>
              <span>{version || 'local'} · runs on your own device</span>
            </footer>
          </div>
        </div>

        <nav className="bottomnav" aria-label="Sections">
          {PHONE_TABS.map((id) => {
            const t = TABS.find((x) => x.id === id)
            return (
              <button
                key={id}
                type="button"
                className={'bnav-item' + (tab === id ? ' active' : '')}
                onClick={() => setTab(id)}
                aria-current={tab === id ? 'page' : undefined}
              >
                <Icon name={t.icon} size={20} />
                <span>{t.label}</span>
              </button>
            )
          })}
          <button
            type="button"
            className={
              'bnav-item' + (['remote', 'status', 'guides'].includes(tab) ? ' active' : '')
            }
            onClick={() => setMenuOpen(true)}
            aria-expanded={menuOpen}
          >
            <Icon name="menu" size={20} />
            <span>More</span>
          </button>
        </nav>
      </div>

      {menuOpen && (
        <div
          className="sheet-backdrop"
          onClick={() => setMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="All sections"
        >
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grip" aria-hidden="true" />
            <div className="sheet-title">All sections</div>
            {TABS.map((t, i) => (
              <button
                key={t.id}
                type="button"
                className={'sheet-row' + (tab === t.id ? ' active' : '')}
                onClick={() => setTab(t.id)}
              >
                <span className="idx">{String(i + 1).padStart(2, '0')}</span>
                <Icon name={t.icon} size={17} />
                <span>{t.label}</span>
                {tab === t.id && (
                  <span style={{ marginLeft: 'auto' }}>
                    <Icon name="check" size={15} />
                  </span>
                )}
              </button>
            ))}
            <div className="sheet-foot">
              <span className="mono-label">{version || 'local'}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTheme((cur) => nextTheme(cur))}
              >
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
                {theme === 'dark' ? 'Light theme' : 'Dark theme'}
              </button>
            </div>
          </div>
        </div>
      )}

      <Toasts />
    </>
  )
}