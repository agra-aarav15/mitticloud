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
  { id: 'home', label: 'Home', icon: 'pot' },
  { id: 'photos', label: 'Photos', icon: 'image' },
  { id: 'files', label: 'Files', icon: 'folder' },
  { id: 'host', label: 'Host', icon: 'globe' },
  { id: 'remote', label: 'Remote', icon: 'link' },
  { id: 'status', label: 'Status', icon: 'gauge' },
  { id: 'guides', label: 'Guides', icon: 'shield' }
]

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

  const setTab = (id) => {
    setTabState(id)
    window.history.replaceState(null, '', id === 'home' ? '#' : '#' + id)
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    const onHash = () => setTabState(tabFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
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

  const roleLabel = headerStatus ? deviceRoleLabel(headerStatus.device) : 'Online'
  const version = headerStatus && headerStatus.version ? 'v' + headerStatus.version : ''

  return (
    <>
      <div className="app">
        <header className="topbar">
          <button
            type="button"
            className="brand"
            onClick={() => setTab('home')}
            aria-label="MittiCloud Home"
          >
            <div className="brandmark">
              <Icon name="pot" size={20} />
            </div>
            <div>
              <div className="brandname-row">
                <span className="brandname">MittiCloud</span>
                {version && <span className="chip">{version}</span>}
              </div>
              <div className="tagline">Private personal cloud · zero subscriptions</div>
            </div>
          </button>

          <div className="topbar-right">
            <button
              type="button"
              className={'status-pill ' + (serverUp ? 'is-live' : 'is-off')}
              onClick={() => setTab('status')}
              title={serverUp ? 'Server online — view Status' : 'Server unreachable'}
            >
              <span className="livedot" aria-hidden="true" />
              <span className="status-pill-text">{serverUp ? roleLabel : 'Offline'}</span>
            </button>

            <button
              type="button"
              className="theme-toggle"
              onClick={() => setTheme((cur) => nextTheme(cur))}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
            </button>
          </div>
        </header>

        <nav className="tabbar" role="tablist" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={'tab' + (tab === t.id ? ' active' : '')}
              onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} size={16} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        <main className="main" role="tabpanel">
          <div className="main-fade" key={tab}>
            {tab === 'home' && <HomePanel onGoTo={setTab} />}
            {tab === 'photos' && <PhotosPanel />}
            {tab === 'files' && <FilesPanel />}
            {tab === 'host' && <HostPanel />}
            {tab === 'remote' && <RemotePanel onGoTo={setTab} />}
            {tab === 'status' && <StatusPanel />}
            {tab === 'guides' && <GuidesPanel onGoTo={setTab} />}
          </div>
        </main>

        <footer className="foot muted">
          MittiCloud · free &amp; open source (AGPL-3.0) · runs on your own device
          {version ? ' · ' + version : ''}
        </footer>
      </div>
      <Toasts />
    </>
  )
}
