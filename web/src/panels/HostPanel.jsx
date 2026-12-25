import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { PageHead } from '../ui.jsx'
import {
  toast,
  humanizeBytes,
  timeAgo,
  copyText,
  shareOrCopy,
  fetchApps,
  createApp,
  uploadAppZip,
  uploadSiteFiles,
  siteWriteHeaders,
  fetchSiteDeploys,
  deployApp,
  appAction,
  fetchAppLogs,
  updateAppConfig,
  deleteAppReq,
  exportApp,
  fetchDeepHealth
} from '../api.js'
import { buildStarterSiteFiles, pickStarterSiteName } from '../starterSite.js'
import CodeEditor from './CodeEditor.jsx'
import SiteEditor from './SiteEditor.jsx'
import CfPublish from './CfPublish.jsx'
import Tools from './Tools.jsx'
import './HostPanel.css'

const POLL_MS = 30000
const APP_POLL_MS = 3000
const NAME_RE = /^[a-z0-9-]{1,32}$/
const BATCH_FILES = 100
const BATCH_BYTES = 64 * 1024 * 1024

async function j(res) {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(d.error || res.statusText), { status: res.status })
  return d
}

const fetchSites = () => fetch('/api/sites').then(j).then((d) => d.sites || [])

const createSite = async (name) =>
  fetch('/api/sites', {
    method: 'POST',
    headers: await siteWriteHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name })
  }).then(j)

const uploadSiteZip = async (name, file) => {
  const fd = new FormData()
  fd.append('zip', file)
  return fetch('/api/sites/' + encodeURIComponent(name) + '/zip', {
    method: 'POST',
    headers: await siteWriteHeaders(),
    body: fd
  }).then(j)
}

const siteUsageReq = (name) => fetch('/api/sites/' + encodeURIComponent(name) + '/usage').then(j)

async function uploadFolderMultipart(url, files, relOf, onProgress) {
  const batches = []
  let cur = []
  let curBytes = 0
  for (const f of files) {
    if (cur.length > 0 && (cur.length >= BATCH_FILES || curBytes + f.size > BATCH_BYTES)) {
      batches.push(cur)
      cur = []
      curBytes = 0
    }
    cur.push(f)
    curBytes += f.size
  }
  if (cur.length > 0) batches.push(cur)
  let done = 0
  const writeHeaders = url.startsWith('/api/sites/') ? await siteWriteHeaders() : undefined
  for (const batch of batches) {
    const fd = new FormData()
    for (const f of batch) fd.append(relOf(f), f, f.name)
    await j(await fetch(url, { method: 'POST', headers: writeHeaders, body: fd }))
    done += batch.length
    if (onProgress) onProgress(done, files.length)
  }
  return done
}

const nativeHost = () => (window.MittiCloud && window.MittiCloud.pickFolder ? window.MittiCloud : null)

const deleteSite = async (name) =>
  fetch('/api/sites/' + encodeURIComponent(name), {
    method: 'DELETE',
    headers: await siteWriteHeaders()
  }).then(j)

function relPath(f) {
  const p = String(f.webkitRelativePath || f.name).replace(/\\/g, '/')
  const parts = p.split('/')
  return (parts.length > 1 ? parts.slice(1) : parts).join('/') || f.name
}

function normalizeNativeFiles(rep) {
  return (rep.files || []).map((f) => {
    const p = String(f.path || '').replace(/\\/g, '/')
    const parts = p.split('/')
    return {
      webkitRelativePath: p,
      name: parts[parts.length - 1] || p,
      size: Number(f.size) || 0
    }
  })
}

function suggestName(raw) {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/\.zip$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return s || 'my-site'
}

function detectKind(relPaths) {
  if (relPaths.some((p) => p === 'package.json')) return 'app'
  if (relPaths.some((p) => !p.includes('/') && p.endsWith('.js') && !p.endsWith('.config.js'))) return 'app'
  return 'site'
}

function siteUrl(name) {
  return window.location.origin + '/s/' + name + '/'
}

function appUrl(port) {
  return 'http://' + window.location.hostname + ':' + port
}

function siteDiagnosis(h) {
  if (!h || h.up) return null
  if (h.status === 404) {
    return "Nothing answers at / — the site's files may be missing an index.html at the root. Update re-uploads them."
  }
  if (h.status) {
    return 'The server answered HTTP ' + h.status + " — open it to see what's wrong."
  }
  if (h.error) return 'Not reachable right now — it may come back, or it was removed.'
  return null
}

function appStatusInfo(app) {
  const step = app.deployStep || ''
  if (step === 'waiting') return { label: 'Queued', tone: 'chip-warn' }
  if (step === 'installing') return { label: 'Installing', tone: 'chip-accent' }
  if (step === 'building') return { label: 'Building', tone: 'chip-accent' }
  if (step === 'starting') return { label: 'Starting', tone: 'chip-accent' }
  if (step.startsWith('failed:')) return { label: 'Failed at ' + step.slice(7), tone: 'chip-danger' }
  if (app.state === 'running') return { label: 'Live', tone: 'chip-ok' }
  if (app.state === 'starting') return { label: 'Starting', tone: 'chip-accent' }
  if (app.state === 'crashed') return { label: 'Crashed', tone: 'chip-danger' }
  return { label: 'Stopped', tone: '' }
}

export default function HostPanel() {
  const [sites, setSites] = useState(null)
  const [apps, setApps] = useState(null)
  const [siteHealth, setSiteHealth] = useState({})
  const [usageByName, setUsageByName] = useState({})

  // add flow
  const [picked, setPicked] = useState(null) // {kind:'folder'|'zip', files?, file?, suggested}
  const [nativePicked, setNativePicked] = useState(null)
  const [nameDraft, setNameDraft] = useState('')
  const [kind, setKind] = useState('site')
  const [publishing, setPublishing] = useState(false)
  const [progress, setProgress] = useState('')
  const [confirmBuild, setConfirmBuild] = useState(null) // { appName, source }
  const [draggingZip, setDraggingZip] = useState(false)

  // live moment
  const [live, setLive] = useState(null) // {kind, name, url}

  // per-card state
  const [confirmName, setConfirmName] = useState(null)
  const [busyName, setBusyName] = useState(null)
  const [previewSite, setPreviewSite] = useState(null)
  const [openLogs, setOpenLogs] = useState(null)
  const [logs, setLogs] = useState([])
  const [openDeploy, setOpenDeploy] = useState(null)
  const [deploys, setDeploys] = useState([])
  const [editorFile, setEditorFile] = useState(null)
  const [siteEditor, setSiteEditor] = useState(null)
  const [restartHint, setRestartHint] = useState(null)

  const mountedRef = useRef(true)
  const confirmTimerRef = useRef(null)
  const updateInputRef = useRef(null)
  const folderInputRef = useRef(null)
  const nativeTargetRef = useRef(null)
  const nativeDoneRef = useRef(null)

  const load = useCallback(async (withUsage = true) => {
    let list = []
    let appList = []
    try {
      list = await fetchSites()
    } catch {
      list = []
    }
    try {
      appList = await fetchApps()
    } catch {
      appList = []
    }
    if (!mountedRef.current) return
    setSites(list)
    setApps(appList)
    if (withUsage && list.length > 0) {
      const found = await Promise.all(
        list.map(async (s) => {
          try {
            const u = await siteUsageReq(s.name)
            return u ? [s.name, u] : null
          } catch {
            return null
          }
        })
      )
      if (!mountedRef.current) return
      const map = {}
      for (const f of found) if (f) map[f[0]] = f[1]
      setUsageByName(map)
    }
  }, [])

  const loadHealth = useCallback(async () => {
    try {
      const d = await fetchDeepHealth()
      if (!mountedRef.current) return
      const map = {}
      for (const r of d.sites?.results || []) {
        map[r.name] = { up: r.up, status: r.status, error: r.error, hint: r.hint }
      }
      setSiteHealth(map)
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    load()
    loadHealth()
    const siteTimer = setInterval(() => {
      load(false)
      loadHealth()
    }, POLL_MS)
    const appTimer = setInterval(() => {
      fetchApps()
        .then((a) => mountedRef.current && setApps(a))
        .catch(() => {})
    }, APP_POLL_MS)
    return () => {
      mountedRef.current = false
      clearInterval(siteTimer)
      clearInterval(appTimer)
      clearTimeout(confirmTimerRef.current)
    }
  }, [load, loadHealth])

  useEffect(() => {
    if (!openDeploy) return
    let alive = true
    setDeploys([])
    fetchSiteDeploys(openDeploy)
      .then((d) => alive && setDeploys(d))
      .catch(() => alive && setDeploys([]))
    return () => {
      alive = false
    }
  }, [openDeploy])

  useEffect(() => {
    if (openDeploy && (sites || []).length > 0 && !sites.some((s) => s.name === openDeploy)) {
      setOpenDeploy(null)
    }
  }, [sites, openDeploy])

  useEffect(() => {
    if (!openLogs) return
    let alive = true
    const pull = () =>
      fetchAppLogs(openLogs)
        .then((d) => alive && setLogs(d.lines || []))
        .catch(() => {})
    pull()
    const t = setInterval(pull, 2500)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [openLogs])

  useEffect(() => {
    if (openLogs && !(apps || []).some((a) => a.name === openLogs)) setOpenLogs(null)
  }, [apps, openLogs])

  const nativeUpload = (target, name) =>
    new Promise((resolve) => {
      nativeDoneRef.current = (json) => {
        let r = null
        try {
          r = JSON.parse(json)
        } catch {
          r = null
        }
        resolve(r && typeof r.ok === 'boolean' ? r : { ok: false, error: 'Bad upload report from the app' })
      }
      nativeHost().uploadPicked(target, name)
    })

  const updateWithNative = async (target, name, files) => {
    setBusyName(name)
    setProgress('Uploading 0/' + files.length)
    try {
      const r = await nativeUpload(target === 'app' ? 'apps' : 'sites', name)
      if (!r.ok) throw new Error(r.error || 'The phone could not store the folder')
      if (target === 'app') {
        setProgress('Restarting…')
        await deployApp(name, files.some((f) => relPath(f) === 'package.json'))
        setLive({ kind: 'app', name, url: null })
        toast('App updated and restarted', 'ok')
        await load(false)
      } else {
        setLive({ kind: 'site', name, url: siteUrl(name) })
        toast('Site updated', 'ok')
        await load(true)
        loadHealth()
      }
    } catch (err) {
      toast(err.message || 'Could not update', 'err')
    } finally {
      if (mountedRef.current) {
        setBusyName(null)
        setProgress('')
      }
    }
  }

  useEffect(() => {
    window.onNativeFolderPicked = (json) => {
      let rep = null
      try {
        rep = JSON.parse(json)
      } catch {
        rep = null
      }
      if (!rep || !Array.isArray(rep.files) || rep.files.length === 0) {
        toast((rep && rep.error) || 'No files came back from the folder picker', 'err')
        return
      }
      const files = normalizeNativeFiles(rep)
      const target = nativeTargetRef.current
      nativeTargetRef.current = null
      if (target) {
        updateWithNative(target.target, target.name, files)
        return
      }
      const suggested = suggestName(String(files[0].webkitRelativePath || '').split('/')[0])
      setPicked(null)
      setNativePicked({ files })
      setNameDraft(suggested)
      setKind(detectKind(files.map(relPath)))
    }
    window.onNativeUploadProgress = (json) => {
      try {
        const p = JSON.parse(json)
        if (mountedRef.current) setProgress('Uploading ' + p.done + '/' + p.total)
      } catch {
        /* ignore */
      }
    }
    window.onNativeUploadDone = (json) => {
      const done = nativeDoneRef.current
      nativeDoneRef.current = null
      if (done) done(json)
    }
    return () => {
      delete window.onNativeFolderPicked
      delete window.onNativeUploadProgress
      delete window.onNativeUploadDone
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setFolderInput = (el) => {
    if (el) el.webkitdirectory = true
  }

  const pickFolder = (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) {
      toast('That folder is empty', 'info')
      return
    }
    const suggested = suggestName(String(files[0].webkitRelativePath || files[0].name).split('/')[0])
    setPicked({ kind: 'folder', files, suggested })
    setNameDraft(suggested)
    setKind(detectKind(files.map(relPath)))
    setConfirmBuild(null)
  }

  const loadZipFile = (file) => {
    if (!file) return
    const suggested = suggestName(file.name)
    setPicked({ kind: 'zip', file, suggested })
    setNameDraft(suggested)
    setKind('site')
    setConfirmBuild(null)
  }

  const pickZip = (e) => {
    const file = (e.target.files || [])[0]
    e.target.value = ''
    loadZipFile(file)
  }

  const validName = () => {
    const n = nameDraft.trim()
    if (!n) {
      toast('Give it a name first', 'info')
      return null
    }
    if (!NAME_RE.test(n)) {
      toast('Name can use lowercase letters, digits and dashes (max 32)', 'err')
      return null
    }
    return n
  }

  const publishSite = async (siteName, source) => {
    setProgress('Creating ' + siteName + '…')
    try {
      try {
        await createSite(siteName)
      } catch (err) {
        if (err.status !== 409) throw err
        toast('Already exists — updating its files', 'info')
      }
      if (source.kind === 'zip') {
        setProgress('Publishing zip…')
        const r = await uploadSiteZip(siteName, source.file)
        const n = r && typeof r.files === 'number' ? r.files : null
        toast(n != null ? 'Published ' + n + ' files' : 'Site published', 'ok')
      } else if (source.kind === 'native') {
        const r = await nativeUpload('sites', siteName)
        if (!r.ok) throw new Error(r.error || 'The phone could not store the folder')
        toast('Published ' + (r.written || source.files.length) + ' files', 'ok')
      } else {
        setProgress('Uploading 0/' + source.files.length)
        await uploadFolderMultipart(
          '/api/sites/' + encodeURIComponent(siteName) + '/upload',
          source.files,
          relPath,
          (done, total) => mountedRef.current && setProgress('Uploading ' + done + '/' + total)
        )
      }
      setLive({ kind: 'site', name: siteName, url: siteUrl(siteName) })
      setPicked(null)
      setNativePicked(null)
      setNameDraft('')
      await load(true)
      loadHealth()
    } catch (err) {
      toast(err.message || 'Could not publish the site', 'err')
    } finally {
      if (mountedRef.current) setProgress('')
    }
  }

  const runPublishApp = async (appName, source, hasPkg) => {
    setPublishing(true)
    setConfirmBuild(null)
    setProgress('Creating ' + appName + '…')
    try {
      try {
        await createApp(appName)
      } catch (err) {
        if (err.status !== 409) throw err
        toast('Already exists — updating its files', 'info')
      }
      if (source.kind === 'zip') {
        setProgress('Publishing zip…')
        await uploadAppZip(appName, source.file)
      } else if (source.kind === 'native') {
        const r = await nativeUpload('apps', appName)
        if (!r.ok) throw new Error(r.error || 'The phone could not store the folder')
      } else {
        setProgress('Uploading 0/' + source.files.length)
        await uploadFolderMultipart(
          '/api/apps/' + encodeURIComponent(appName) + '/upload',
          source.files,
          relPath,
          (done, total) => mountedRef.current && setProgress('Uploading ' + done + '/' + total)
        )
      }
      setProgress(hasPkg ? 'Installing packages…' : 'Starting…')
      const r = await deployApp(appName, hasPkg)
      setLive({ kind: 'app', name: appName, url: appUrl(r.port), port: r.port })
      toast((hasPkg ? 'Packages installed — a' : 'A') + 'pp is live', 'ok')
      setPicked(null)
      setNativePicked(null)
      setNameDraft('')
      await load(false)
    } catch (err) {
      toast(err.message || 'Could not deploy the app', 'err')
    } finally {
      if (mountedRef.current) {
        setPublishing(false)
        setProgress('')
      }
    }
  }

  const publish = async () => {
    const siteName = validName()
    const source = nativePicked ? { kind: 'native', files: nativePicked.files } : picked
    if (!siteName || !source || publishing) return
    if (kind === 'app') {
      const hasPkg =
        source.kind === 'zip' ? true : source.files.some((f) => relPath(f) === 'package.json')
      if (hasPkg) {
        setConfirmBuild({ appName: siteName, source, hasPkg })
        return
      }
      await runPublishApp(siteName, source, false)
    } else {
      setPublishing(true)
      try {
        await publishSite(siteName, source)
      } finally {
        if (mountedRef.current) setPublishing(false)
      }
    }
  }

  const createStarterSite = async () => {
    if (publishing) return
    // The list in memory can be stale (another tab, a slow first load). If the
    // server says the name is taken, move to the next free name instead of
    // failing the click.
    let name = pickStarterSiteName(sites || [])
    setPublishing(true)
    try {
      let created = false
      for (let attempt = 0; attempt < 5 && !created; attempt++) {
        setProgress('Creating ' + name + '…')
        try {
          await createSite(name)
          created = true
        } catch (err) {
          if (err.status !== 409) throw err
          name = pickStarterSiteName([...(sites || []), { name }])
        }
      }
      if (!created) throw new Error('Could not find a free sample site name')
      await uploadSiteFiles(name, buildStarterSiteFiles(name))
      setLive({ kind: 'site', name, url: siteUrl(name) })
      toast('Sample site "' + name + '" is live', 'ok')
      await load(true)
      loadHealth()
    } catch (err) {
      toast(err.message || 'Could not create sample site', 'err')
    } finally {
      if (mountedRef.current) {
        setPublishing(false)
        setProgress('')
      }
    }
  }

  const askUpdate = (target, name) => {
    if (nativeHost()) {
      nativeTargetRef.current = { target, name }
      nativeHost().pickFolder()
      return
    }
    updateInputRef.current = { target, name }
    const el = document.getElementById(target === 'app' ? 'app-update-input' : 'site-update-input')
    if (el) el.click()
  }

  const onUpdatePick = async (e, target) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    const meta = updateInputRef.current
    if (!meta || !files.length) return
    setBusyName(meta.name)
    try {
      if (target === 'site') {
        setProgress('Updating ' + meta.name + '…')
        try {
          await createSite(meta.name)
        } catch (err) {
          if (err.status !== 409) throw err
        }
        await uploadFolderMultipart(
          '/api/sites/' + encodeURIComponent(meta.name) + '/upload',
          files,
          relPath,
          (done, total) => mountedRef.current && setProgress('Uploading ' + done + '/' + total)
        )
        setLive({ kind: 'site', name: meta.name, url: siteUrl(meta.name) })
        toast('Site updated', 'ok')
        await load(true)
        loadHealth()
      } else {
        const hasPkg = files.some((f) => relPath(f) === 'package.json')
        setProgress('Updating ' + meta.name + '…')
        await uploadFolderMultipart(
          '/api/apps/' + encodeURIComponent(meta.name) + '/upload',
          files,
          relPath,
          (done, total) => mountedRef.current && setProgress('Uploading ' + done + '/' + total)
        )
        setProgress(hasPkg ? 'Installing packages…' : 'Restarting…')
        await deployApp(meta.name, hasPkg)
        setLive({ kind: 'app', name: meta.name, url: null })
        toast('App updated and restarted', 'ok')
        await load(false)
      }
    } catch (err) {
      toast(err.message || 'Could not update', 'err')
    } finally {
      if (mountedRef.current) {
        setBusyName(null)
        setProgress('')
      }
    }
  }

  const copyUrl = async (url) => {
    const ok = await copyText(url)
    toast(ok ? 'Link copied' : "Couldn't copy — the link is " + url, ok ? 'ok' : 'info')
  }

  const shareUrl = async (url, name) => {
    const r = await shareOrCopy(url, name + ' — live from MittiCloud')
    if (r === 'copied') toast('Copied — paste it anywhere', 'ok')
    else if (r === 'failed') toast("Couldn't copy — the link is " + url, 'info')
  }

  const askRemove = (name) => {
    clearTimeout(confirmTimerRef.current)
    setConfirmName(name)
    confirmTimerRef.current = setTimeout(() => setConfirmName(null), 4000)
  }

  const removeSite = async (site) => {
    setBusyName(site.name)
    try {
      await deleteSite(site.name)
      if (mountedRef.current) {
        toast('Site deleted', 'ok')
        setConfirmName(null)
      }
      await load(true)
    } catch (err) {
      toast(err.message || 'Could not delete the site', 'err')
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const appAct = async (app, action, extra = {}) => {
    setBusyName(app.name + ':' + action)
    try {
      await appAction(app.name, action, extra)
      if (action === 'restart') {
        setRestartHint((cur) => {
          const next = { ...cur }
          delete next[app.name]
          return next
        })
      }
      await load(false)
    } catch (err) {
      toast(err.message || 'That did not work', 'err')
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const removeApp = async (app) => {
    setBusyName(app.name)
    try {
      await deleteAppReq(app.name)
      if (mountedRef.current) {
        toast('App deleted', 'ok')
        setConfirmName(null)
      }
      await load(false)
    } catch (err) {
      toast(err.message || 'Could not delete the app', 'err')
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const saveRun = async (app, cmds) => {
    setBusyName(app.name + ':run')
    try {
      await updateAppConfig(app.name, cmds)
      toast('Run settings saved — restart the app to apply', 'ok')
      setRestartHint((cur) => ({ ...cur, [app.name]: true }))
      load(false)
    } catch (err) {
      toast(err.message || 'Could not save run settings', 'err')
    } finally {
      setBusyName(null)
    }
  }

  const saveEnv = async (app, env) => {
    setBusyName(app.name + ':env')
    try {
      await updateAppConfig(app.name, { env })
      toast('Env saved — restart to apply', 'ok')
      await load(false)
    } catch (err) {
      toast(err.message || 'Could not save env', 'err')
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  const doExport = async (app) => {
    setBusyName(app.name + ':export')
    try {
      await exportApp(app.name)
      toast('Export downloaded — any machine with Node can run it', 'ok')
    } catch (err) {
      toast(err.message || 'Could not export', 'err')
    } finally {
      if (mountedRef.current) setBusyName(null)
    }
  }

  return (
    <div className="hs-panel">
      <PageHead
        index="01"
        eyebrow="Projects"
        title="Your projects"
        sub="Add a folder or a ZIP. MittiCloud builds it, runs it and gives you a link — right from this device."
      />

      {live && (
        <section className="hs-live card" aria-label="Publish result">
          <div className="hs-live-dot" aria-hidden="true" />
          <div className="hs-live-text">
            <div className="hs-live-title">
              {live.name} is live{live.kind === 'app' ? ' — and running' : ''}.
            </div>
            {live.url ? (
              <div className="hs-live-url">{live.url}</div>
            ) : (
              <div className="hs-live-url muted">Open the app card below for its link.</div>
            )}
          </div>
          <div className="hs-live-actions">
            {live.url && (
              <a className="btn btn-sm" href={live.url} target="_blank" rel="noreferrer">
                Open <Icon name="external" size={13} />
              </a>
            )}
            {live.url && (
              <button className="btn btn-sm" onClick={() => copyUrl(live.url)}>
                <Icon name="copy" size={13} /> Copy
              </button>
            )}
            {live.url && (
              <button className="btn btn-sm" onClick={() => shareUrl(live.url, live.name)}>
                <Icon name="share" size={13} /> Share
              </button>
            )}
            <button className="btn btn-sm" onClick={() => setLive(null)}>
              Done
            </button>
          </div>
        </section>
      )}

      <section className="hs-block">
        <div className="hs-label muted">Add a project</div>
        <div
          className={'hs-form card' + (draggingZip ? ' drop-active' : '')}
          onDragOver={(e) => {
            e.preventDefault()
            if (!draggingZip) setDraggingZip(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDraggingZip(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDraggingZip(false)
            const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
            const zip = files.find((f) => f.name.toLowerCase().endsWith('.zip'))
            if (zip) loadZipFile(zip)
            else if (files.length) toast('Drop a .zip archive, or use Choose a folder.', 'info')
          }}
        >
          {!picked && !nativePicked ? (
            <>
              <div className="hs-form-row">
                <button
                  className="btn btn-primary"
                  disabled={publishing}
                  onClick={() => {
                    if (nativeHost()) nativeHost().pickFolder()
                    else if (folderInputRef.current) folderInputRef.current.click()
                  }}
                >
                  <Icon name="upload" size={15} />
                  Choose a folder
                </button>
                <input
                  ref={(el) => {
                    folderInputRef.current = el
                    setFolderInput(el)
                  }}
                  type="file"
                  className="hs-file"
                  onChange={pickFolder}
                  multiple
                  disabled={publishing}
                  aria-label="Choose a folder to host"
                  tabIndex={-1}
                />
                <label className="btn hs-pick">
                  <Icon name="file" size={15} />
                  Upload a ZIP
                  <input
                    type="file"
                    className="hs-file"
                    accept=".zip,application/zip,application/x-zip-compressed"
                    onChange={pickZip}
                    disabled={publishing}
                    aria-label="Choose a ZIP file to host"
                  />
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={publishing}
                  onClick={createStarterSite}
                  title="Creates a clean sample page so you can see how hosting works"
                >
                  <Icon name="bolt" size={15} />
                  Create sample site
                </button>
              </div>
              <p className="hs-form-hint muted">
                Any folder or ZIP works. Static websites serve HTML/CSS/JS/media immediately; projects
                with a <code>package.json</code> (Next.js, Express, Node) install, build, and run
                as live backend apps.
              </p>
            </>
          ) : (
            <div className="hs-confirm">
              <div className="hs-confirm-row">
                <input
                  className="input hs-input"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value.toLowerCase())}
                  placeholder="project-name"
                  aria-label="Project name"
                  maxLength={32}
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={publishing}
                />
                <div className="hs-kind" role="group" aria-label="Project type">
                  <button
                    type="button"
                    className={'hs-kind-btn' + (kind === 'site' ? ' on' : '')}
                    onClick={() => setKind('site')}
                    disabled={publishing}
                  >
                    <Icon name="globe" size={14} /> Static site
                  </button>
                  <button
                    type="button"
                    className={'hs-kind-btn' + (kind === 'app' ? ' on' : '')}
                    onClick={() => setKind('app')}
                    disabled={publishing}
                  >
                    <Icon name="terminal" size={14} /> Live backend app
                  </button>
                </div>
              </div>

              <span className="hs-form-hint muted">
                {kind === 'app'
                  ? 'Runs as a Node.js or custom backend app on its own port (installs & builds if package.json exists).'
                  : 'Serves static HTML, CSS, JS, images, and media under /s/' + (nameDraft.trim() || 'name') + '/.'}
              </span>

              {confirmBuild && (
                <div className="confirm-bar" role="alert">
                  <span>
                    Installing dependencies and building <b>{confirmBuild.appName}</b> can take a
                    few minutes on a phone. Start build?
                  </span>
                  <div className="confirm-bar-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmBuild(null)}
                      disabled={publishing}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        runPublishApp(confirmBuild.appName, confirmBuild.source, confirmBuild.hasPkg)
                      }
                      disabled={publishing}
                    >
                      Start build &amp; deploy
                    </button>
                  </div>
                </div>
              )}

              <div className="hs-confirm-row">
                <button className="btn btn-primary" disabled={publishing} onClick={publish}>
                  {publishing && <span className="spin" aria-hidden="true" />}
                  {publishing ? 'Publishing…' : 'Publish project'}
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    setPicked(null)
                    setNativePicked(null)
                    setNameDraft('')
                    setConfirmBuild(null)
                  }}
                  disabled={publishing}
                >
                  Cancel
                </button>
                <span className="hs-form-hint muted">
                  {nativePicked
                    ? nativePicked.files.length +
                      ' files · ' +
                      humanizeBytes(nativePicked.files.reduce((s, f) => s + (f.size || 0), 0))
                    : picked.kind === 'zip'
                      ? 'ZIP — ' + picked.file.name
                      : picked.files.length +
                        ' files · ' +
                        humanizeBytes(picked.files.reduce((s, f) => s + f.size, 0))}
                </span>
              </div>
              {publishing && progress ? <div className="hs-progress">{progress}</div> : null}
            </div>
          )}
          {!publishing && progress ? <div className="hs-progress">{progress}</div> : null}
        </div>
      </section>

      <input
        id="site-update-input"
        ref={setFolderInput}
        type="file"
        className="hs-file"
        onChange={(e) => onUpdatePick(e, 'site')}
        multiple
        aria-hidden="true"
        tabIndex={-1}
      />
      <input
        id="app-update-input"
        ref={setFolderInput}
        type="file"
        className="hs-file"
        onChange={(e) => onUpdatePick(e, 'app')}
        multiple
        aria-hidden="true"
        tabIndex={-1}
      />

      <section className="hs-block stag">
        <div className="hs-label muted">All projects</div>
        {sites === null || apps === null ? (
          <div className="hs-card card" aria-hidden="true">
            {[0, 1].map((i) => (
              <div key={i} className="hs-sk-row">
                <div className="skeleton hs-sk-line" style={{ width: i === 0 ? 160 : 120 }} />
                <div className="skeleton hs-sk-line" style={{ width: 90 }} />
              </div>
            ))}
          </div>
        ) : sites.length === 0 && apps.length === 0 ? (
          <div className="empty">
            <div className="empty-icon" aria-hidden="true">
              <Icon name="globe" size={22} />
            </div>
            <div className="empty-title">No projects yet</div>
            <div className="empty-sub">
              Your projects show up here with their link, logs and run controls. Add a folder or
              a ZIP above, or try a sample site to see how it works.
            </div>
            <button className="btn" onClick={createStarterSite} disabled={publishing}>
              <Icon name="bolt" size={15} /> Try a sample site
            </button>
          </div>
        ) : (
          sites.map((site) => {
            const u = usageByName[site.name]
            const files = u && typeof u.files === 'number' ? u.files : site.fileCount
            const bytes = u && typeof u.bytes === 'number' ? u.bytes : site.bytes
            const h = siteHealth[site.name]
            const diag = (h && h.hint) || siteDiagnosis(h)
            const url = siteUrl(site.name)
            return (
              <section key={site.name} className="hs-card card">
                <div className="hs-card-head">
                  <div className="hs-card-title">
                    <span
                      className={'hs-dot' + (h ? (h.up ? ' is-live' : ' is-dead') : '')}
                      aria-hidden="true"
                    />
                    <span className="hs-name">{site.name}</span>
                    <span className="chip">Static site</span>
                    <span className="chip">
                      {files} {files === 1 ? 'file' : 'files'}
                    </span>
                    <span className="chip">{humanizeBytes(bytes)}</span>
                    {h && !h.up && <span className="chip chip-danger">HTTP {h.status || 'down'}</span>}
                  </div>
                  <div className="hs-card-actions">
                    <button
                      className="btn btn-sm"
                      onClick={() => askUpdate('site', site.name)}
                      disabled={busyName === site.name}
                      title="Upload a fresh folder over this site"
                    >
                      <Icon name="refresh" size={14} /> Update
                    </button>
                    {confirmName === site.name ? (
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => removeSite(site)}
                        disabled={busyName === site.name}
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        className="btn iconbtn btn-danger"
                        onClick={() => askRemove(site.name)}
                        aria-label={'Delete ' + site.name}
                        title="Delete"
                        disabled={busyName === site.name}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                </div>
                {diag && <div className="hs-diag">{diag}</div>}
                <div className="hs-urlrow">
                  <a className="hs-url" href={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                  <button className="btn iconbtn" onClick={() => copyUrl(url)} aria-label="Copy link" title="Copy link">
                    <Icon name="copy" size={14} />
                  </button>
                  <button className="btn iconbtn" onClick={() => shareUrl(url, site.name)} aria-label="Share" title="Share">
                    <Icon name="share" size={14} />
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => setPreviewSite(previewSite === site.name ? null : site.name)}
                    aria-expanded={previewSite === site.name}
                  >
                    <Icon name="eye" size={14} /> {previewSite === site.name ? 'Hide preview' : 'Preview'}
                  </button>
                </div>
                <div className={'xwrap' + (previewSite === site.name ? ' open' : '')}>
                  <div>
                    <div className="hs-preview">
                      <iframe title={'Preview of ' + site.name} src={'/s/' + site.name + '/'} loading="lazy" />
                    </div>
                  </div>
                </div>
                <div className="hs-btnrow">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => setSiteEditor(site.name)}
                    title={'Edit the HTML, CSS and JS of ' + site.name}
                  >
                    <Icon name="code" size={13} /> Edit code
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setOpenDeploy(openDeploy === site.name ? null : site.name)
                      setDeploys([])
                    }}
                    aria-expanded={openDeploy === site.name}
                  >
                    <Icon name="file" size={13} />{' '}
                    {openDeploy === site.name ? 'Hide deploy log' : 'Deploy log'}
                  </button>
                </div>
                <div className={'xwrap' + (openDeploy === site.name ? ' open' : '')}>
                  <div>
                    <div className="deploy-log" aria-label={'Deploy log for ' + site.name}>
                      {openDeploy === site.name &&
                        (deploys.length === 0 ? (
                          <div className="deploy-empty muted">No deploys recorded yet.</div>
                        ) : (
                          deploys.map((d, i) => (
                            <div className="deploy-row" key={d.at + ':' + i}>
                              <span
                                className={'deploy-dot' + (d.status === 'failed' ? ' is-failed' : '')}
                                aria-hidden="true"
                              />
                              <div className="deploy-main">
                                <div className="deploy-line">
                                  <b>{d.summary || d.action}</b>
                                  {d.status === 'failed' && (
                                    <span className="chip chip-danger">Failed</span>
                                  )}
                                  {typeof d.files === 'number' && d.files > 0 && (
                                    <span className="chip">
                                      {d.files} {d.files === 1 ? 'file' : 'files'}
                                    </span>
                                  )}
                                  {typeof d.bytes === 'number' && d.bytes > 0 && (
                                    <span className="chip">{humanizeBytes(d.bytes)}</span>
                                  )}
                                </div>
                                {d.detail && d.detail.length > 0 && (
                                  <div className="deploy-files">
                                    {d.detail.slice(0, 8).join(', ')}
                                    {d.detail.length > 8
                                      ? ' +' + (d.detail.length - 8) + ' more'
                                      : ''}
                                  </div>
                                )}
                                {d.note && <div className="deploy-files">{d.note}</div>}
                              </div>
                              <time className="deploy-time muted" title={d.at}>
                                {timeAgo(d.at)}
                              </time>
                            </div>
                          ))
                        ))}
                    </div>
                  </div>
                </div>
                <div className="hs-meta">
                  <CfPublish site={site.name} />
                  <span className="hs-created muted">hosted {timeAgo(site.createdAt)}</span>
                </div>
              </section>
            )
          })
        )}

        {apps &&
          apps.map((app) => {
            const url = app.port ? appUrl(app.port) : null
            const isRunning = app.state === 'running'
            const isStarting = app.state === 'starting'
            const stInfo = appStatusInfo(app)
            return (
              <section key={app.name} className="hs-card card" aria-label={'App ' + app.name}>
                <div className="hs-card-head">
                  <div className="hs-card-title">
                    <span
                      className={'hs-dot' + (isRunning ? ' is-live' : app.state === 'crashed' ? ' is-dead' : '')}
                      aria-hidden="true"
                    />
                    <span className="hs-name">{app.name}</span>
                    <span className={'chip ' + stInfo.tone}>{stInfo.label}</span>
                    <span className="chip">{app.ramMB != null ? app.ramMB + ' MB' : 'ram —'}</span>
                    <span className="chip">
                      {app.fileCount} {app.fileCount === 1 ? 'file' : 'files'}
                    </span>
                    <span className="chip">{humanizeBytes(app.bytes)}</span>
                    {app.entry && <span className="chip">{app.entry}</span>}
                    {!app.entry && app.startCommand && (
                      <span className="chip" title="Custom start command">
                        {app.startCommand}
                      </span>
                    )}
                  </div>
                  <div className="hs-card-actions">
                    {isRunning || isStarting ? (
                      <button
                        className="btn btn-sm"
                        onClick={() => appAct(app, 'stop')}
                        disabled={busyName === app.name + ':stop'}
                      >
                        <Icon name="stop" size={13} /> Stop
                      </button>
                    ) : (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => appAct(app, 'start')}
                        disabled={busyName === app.name + ':start'}
                      >
                        <Icon name="play" size={13} /> Start
                      </button>
                    )}
                    <button
                      className={'btn btn-sm' + (restartHint && restartHint[app.name] ? ' hs-restart-pulse' : '')}
                      onClick={() => appAct(app, 'restart')}
                      disabled={busyName === app.name + ':restart' || app.state === 'stopped'}
                      title={app.state === 'stopped' ? 'Start it first' : 'Restart the process'}
                    >
                      <Icon name="refresh" size={13} /> Restart
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => askUpdate('app', app.name)}
                      disabled={busyName === app.name}
                    >
                      <Icon name="upload" size={13} /> Update
                    </button>
                    {confirmName === app.name ? (
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => removeApp(app)}
                        disabled={busyName === app.name}
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        className="btn iconbtn btn-danger"
                        onClick={() => askRemove(app.name)}
                        aria-label={'Delete ' + app.name}
                        title="Delete"
                        disabled={busyName === app.name}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="hs-urlrow">
                  {url ? (
                    <>
                      <a className="hs-url" href={url} target="_blank" rel="noreferrer">
                        {url}
                      </a>
                      <button className="btn iconbtn" onClick={() => copyUrl(url)} aria-label="Copy app link" title="Copy app link">
                        <Icon name="copy" size={14} />
                      </button>
                      <button className="btn iconbtn" onClick={() => shareUrl(url, app.name)} aria-label="Share" title="Share">
                        <Icon name="share" size={14} />
                      </button>
                    </>
                  ) : (
                    <span className="muted">Stopped — start it to get its link.</span>
                  )}
                </div>
                <div className="hs-btnrow">
                  <button
                    className="btn btn-sm"
                    onClick={() => setEditorFile('apps/' + app.name + '/' + (app.entry || 'index.js'))}
                    title={'Edit ' + (app.entry || 'index.js')}
                  >
                    <Icon name="code" size={13} /> Edit code
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setOpenLogs(openLogs === app.name ? null : app.name)
                      setLogs([])
                    }}
                    aria-expanded={openLogs === app.name}
                  >
                    <Icon name="file" size={13} /> {openLogs === app.name ? 'Hide logs' : 'Logs'}
                  </button>
                  <button className="btn btn-sm" onClick={() => doExport(app)} disabled={busyName === app.name + ':export'}>
                    <Icon name="download" size={13} /> Export
                  </button>
                  <AppEnv app={app} busy={busyName === app.name + ':env'} onSave={saveEnv} />
                  <AppRun app={app} busy={busyName === app.name + ':run'} onSave={saveRun} />
                </div>
                {restartHint && restartHint[app.name] && (
                  <div className="hs-restart-note">
                    Code saved — hit Restart to serve the new version.
                  </div>
                )}
                <div className={'xwrap' + (openLogs === app.name ? ' open' : '')}>
                  <div>
                    <pre className="hs-logs">
                      {openLogs === app.name
                        ? logs.length === 0
                          ? 'No output yet.'
                          : logs.slice(-40).join('\n')
                        : ''}
                    </pre>
                  </div>
                </div>
                <div className="hs-meta">
                  <span className="muted">
                    Backend server · for a public internet URL, enable the Cloudflare tunnel below. Added{' '}
                    {timeAgo(app.createdAt)}.
                  </span>
                </div>
              </section>
            )
          })}
      </section>

      <Tools sites={sites === null ? [] : sites} />

      {siteEditor && (
        <SiteEditor
          site={siteEditor}
          onClose={(saved) => {
            const changed = siteEditor
            setSiteEditor(null)
            if (saved) {
              setOpenDeploy(changed)
              setDeploys([])
            }
            load(true)
            loadHealth()
          }}
        />
      )}

      {editorFile && (
        <CodeEditor
          path={editorFile}
          onClose={(saved) => {
            const appMatch = editorFile.match(/^apps\/([a-z0-9-]+)\//)
            if (saved && appMatch) {
              setRestartHint((cur) => ({ ...cur, [appMatch[1]]: true }))
            }
            setEditorFile(null)
            load(false)
          }}
        />
      )}
    </div>
  )
}

function AppEnv({ app, busy, onSave }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (open) {
      const entries = Object.entries(app.env || {})
      setRows(entries.length ? entries.map(([k, v]) => ({ k, v })) : [{ k: '', v: '' }])
    }
  }, [open, app.env])
  return (
    <div className={'hs-env' + (open ? ' open' : '')}>
      <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="lock" size={13} /> Env
      </button>
      <div className={'xwrap' + (open ? ' open' : '')}>
        <div>
          <div className="hs-env-body">
            {rows.map((row, i) => (
              <div key={i} className="hs-env-row">
                <input
                  className="input"
                  placeholder="NAME"
                  value={row.k}
                  onChange={(e) =>
                    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, k: e.target.value } : r)))
                  }
                  aria-label={'Env name ' + (i + 1)}
                  spellCheck={false}
                  autoCapitalize="off"
                />
                <input
                  className="input"
                  placeholder="value"
                  value={row.v}
                  onChange={(e) =>
                    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, v: e.target.value } : r)))
                  }
                  aria-label={'Env value ' + (i + 1)}
                  spellCheck={false}
                />
                <button
                  className="btn iconbtn"
                  onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}
                  aria-label={'Remove env row ' + (i + 1)}
                  title="Remove"
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            <div className="hs-env-actions">
              <button className="btn btn-sm" onClick={() => setRows((cur) => [...cur, { k: '', v: '' }])}>
                <Icon name="plus" size={13} /> Add
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => {
                  const env = {}
                  for (const r of rows) {
                    if (r.k.trim()) env[r.k.trim()] = r.v
                  }
                  onSave(app, env)
                  setOpen(false)
                }}
              >
                Save env
              </button>
            </div>
            <span className="muted hs-env-note">Available as process.env.NAME — restart to apply.</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function AppRun({ app, busy, onSave }) {
  const [open, setOpen] = useState(false)
  const [startCmd, setStartCmd] = useState('')
  const [installCmd, setInstallCmd] = useState('')
  useEffect(() => {
    if (open) {
      setStartCmd(app.startCommand || '')
      setInstallCmd(app.installCommand || '')
    }
  }, [open, app.startCommand, app.installCommand])
  return (
    <div className={'hs-env' + (open ? ' open' : '')}>
      <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="terminal" size={13} /> Run
      </button>
      <div className={'xwrap' + (open ? ' open' : '')}>
        <div>
          <div className="hs-env-body">
            <label className="hs-run-label" htmlFor={'run-start-' + app.name}>
              Start command
            </label>
            <input
              id={'run-start-' + app.name}
              className="input"
              placeholder="python app.py · php -S 0.0.0.0:%PORT% · node server.js"
              value={startCmd}
              onChange={(e) => setStartCmd(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
            />
            <label className="hs-run-label" htmlFor={'run-install-' + app.name}>
              Install command (optional)
            </label>
            <input
              id={'run-install-' + app.name}
              className="input"
              placeholder="pip install -r requirements.txt"
              value={installCmd}
              onChange={(e) => setInstallCmd(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
            />
            <div className="hs-env-actions">
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => {
                  onSave(app, { startCommand: startCmd.trim(), installCommand: installCmd.trim() })
                  setOpen(false)
                }}
              >
                Save run settings
              </button>
            </div>
            <span className="muted hs-env-note">
              Runs in the app folder with PORT set. On Windows use %PORT%; on Linux/Android use
              $PORT. Leave blank for auto Node detection.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
