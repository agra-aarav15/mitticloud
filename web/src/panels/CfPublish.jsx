import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { toast, copyText, fetchCfStatus, saveCfToken, clearCfToken, publishCfSite } from '../api.js'

export default function CfPublish({ site }) {
  const [cf, setCf] = useState(null)
  const [tokenDraft, setTokenDraft] = useState('')
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const alive = useRef(true)

  const refresh = useCallback(() => {
    fetchCfStatus()
      .then((d) => {
        if (!alive.current) return
        setCf(d)
        if (d.connected && d.accounts && d.accounts.length) {
          setAccountId((cur) => cur || d.accounts[0].id)
        }
      })
      .catch((err) => {
        if (!alive.current) return
        setCf({ connected: false, error: err.message || 'status unavailable' })
      })
  }, [])

  useEffect(() => {
    alive.current = true
    refresh()
    return () => {
      alive.current = false
    }
  }, [refresh])

  const connect = async () => {
    setBusy(true)
    try {
      const d = await saveCfToken(tokenDraft.trim())
      setCf({ connected: true, accounts: d.accounts || [] })
      if (d.accounts && d.accounts.length) setAccountId(d.accounts[0].id)
      setTokenDraft('')
      toast('Cloudflare connected — token stored on this device only', 'ok')
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    try {
      await clearCfToken()
      setCf({ connected: false })
      toast('Cloudflare disconnected', 'ok')
    } catch (err) {
      toast(err.message, 'err')
    }
  }

  const publish = async () => {
    setBusy(true)
    setResult(null)
    try {
      const d = await publishCfSite(site, accountId)
      setResult(d)
      toast('Site is live on Cloudflare', 'ok')
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const copy = async (text, label) => {
    const ok = await copyText(text)
    toast(ok ? label + ' copied' : "Couldn't copy — select the text manually", ok ? 'ok' : 'info')
  }

  if (cf === null) return <span className="muted hs-cf">Cloudflare…</span>

  if (!cf.connected) {
    return (
      <details className="hs-cf">
        <summary className="btn btn-sm">
          <Icon name="cloud" size={13} /> Publish to Cloudflare Pages
        </summary>
        <div className="hs-cf-body">
          <p className="muted">
            Deploy this static site to Cloudflare Pages with a token that has{' '}
            <b>Cloudflare Pages: Edit</b> permission.
          </p>
          <div className="hs-btnrow">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder="Paste Cloudflare API token"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
            />
            <button className="btn btn-sm btn-primary" disabled={busy || !tokenDraft.trim()} onClick={connect}>
              {busy && <span className="spin" aria-hidden="true" />}
              Connect
            </button>
          </div>
          {cf.error && (
            <p className="hs-cf-err">
              Couldn't read Cloudflare status — {cf.error}.{' '}
              <button className="tools-retry" onClick={refresh}>
                Retry
              </button>
            </p>
          )}
        </div>
      </details>
    )
  }

  const accounts = cf.accounts || []
  return (
    <div className="hs-cf">
      {accounts.length > 1 ? (
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Cloudflare account">
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      ) : (
        accounts[0] && <span className="chip">{accounts[0].name}</span>
      )}
      <button className="btn btn-sm btn-primary" disabled={busy || !site} onClick={publish}>
        <Icon name="cloud" size={13} /> {busy ? 'Publishing…' : 'Publish to Pages'}
      </button>
      <button className="btn btn-sm" disabled={busy} onClick={disconnect} title="Forget the stored token">
        Disconnect
      </button>
      {result && (
        <div className="hs-cf-result">
          <button className="tools-url live" onClick={() => copy(result.url, 'Live URL')}>
            <span>{result.url}</span>
            <Icon name="copy" size={13} />
          </button>
          <span className="muted">
            {result.files} files published
            {result.uploaded === 0 ? ' — nothing new, Cloudflare reused every file' : ''}.
          </span>
        </div>
      )}
    </div>
  )
}
