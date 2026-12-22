import React from 'react'
import { Icon } from './icons.jsx'

// Shared layout primitives. Every panel opens with the same head so the app
// reads as one system: numbered eyebrow, editorial title, lede, actions.

export function PageHead({ index, eyebrow, title, sub, actions, meta }) {
  return (
    <header className="page-head">
      <div>
        {eyebrow && (
          <div className="page-eyebrow">
            {index && <span className="idx">{index}</span>}
            {index && <span className="sep" aria-hidden="true" />}
            <span>{eyebrow}</span>
          </div>
        )}
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
        {meta && meta.length > 0 && (
          <div className="page-meta">
            {meta.map((m) => (
              <span key={m.label}>
                {m.label} <b>{m.value}</b>
              </span>
            ))}
          </div>
        )}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

export function SectionHead({ title, count, note, aside, icon }) {
  return (
    <div className="sec-head">
      <div className="sec-title">
        {icon && <Icon name={icon} size={15} />}
        <span>{title}</span>
        {count !== undefined && count !== null && (
          <span className="sec-count">{count}</span>
        )}
      </div>
      {aside || (note ? <span className="sec-note">{note}</span> : null)}
    </div>
  )
}

export function EmptyState({ icon = 'folder', title, sub, action }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={20} />
      </div>
      <div className="empty-title">{title}</div>
      {sub && <p className="empty-sub">{sub}</p>}
      {action}
    </div>
  )
}

export function SkeletonRows({ rows = 3, height = 58 }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  )
}

export function SkeletonCards({ count = 3, height = 132 }) {
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  )
}

// Splits a headline into lines that rise in one after another. Motion with
// anticipation: each line starts 40ms after the one before.
export function Headline({ lines, delay = 0 }) {
  return (
    <h1 className="hero-title">
      {lines.map((line, i) => (
        <span className="hero-line" key={i}>
          <span style={{ animationDelay: `${delay + i * 60}ms` }}>{line}</span>
        </span>
      ))}
    </h1>
  )
}