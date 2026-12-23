import { useEffect, useRef, useState } from 'react'

// count-up for real numbers on tiles and status — 0 → target over 600ms,
// instant when the user asked for reduced motion or the number is not countable
export function useCountUp(target, duration = 600) {
  const [val, setVal] = useState(target)
  const fromRef = useRef(target)

  useEffect(() => {
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = fromRef.current
    if (reduce || !isFinite(target) || from === target) {
      fromRef.current = target
      setVal(target)
      return
    }
    let raf
    const t0 = performance.now()
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      const v = Math.round(from + (target - from) * eased)
      fromRef.current = v
      setVal(v)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])

  return val
}

// Writes normalized scroll progress (--scroll-p: 0..1) and pixel offset
// (--scroll-y) onto a container ref for subtle scroll-linked transforms.
// Strictly static when prefers-reduced-motion is enabled.
export function useScrollMotion(ref) {
  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined') return
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      el.style.setProperty('--scroll-p', '0')
      el.style.setProperty('--scroll-y', '0px')
      return
    }
    let raf = 0
    const update = () => {
      raf = 0
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
      const y = Math.max(0, window.scrollY || 0)
      const p = Math.min(1, y / max)
      el.style.setProperty('--scroll-p', p.toFixed(4))
      el.style.setProperty('--scroll-y', `${Math.min(y, 600).toFixed(1)}px`)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [ref])
}
