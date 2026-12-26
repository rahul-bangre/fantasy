import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { setTheme, useTheme } from '../lib/theme'
import type { Position } from '../lib/types'

export const PosChip = ({ pos }: { pos: Position }) =>
  <span className={`pos ${pos}`}>{pos}</span>

/** A section heading. */
export function Eyebrow ({ children }: { children: ReactNode }) {
  return <div className="eyebrow-rule"><span className="eyebrow">{children}</span></div>
}

/**
 * Every screen opens the same way.
 *
 * The old pattern put a tracked-out grey label *above* the title — "GOOD TO
 * SEE YOU", "STEP ONE OF ONE". A kicker like that asks to be read first and
 * then turns out to say nothing; the heading was always carrying the screen on
 * its own. So the context moves underneath, where it reads as the second half
 * of the sentence, and the title gets the top of the page to itself.
 */
export function PageHead ({ title, meta, aside, below, size = 'compact', keepMeta = false }: {
  title: ReactNode
  meta?: ReactNode
  aside?: ReactNode
  /** A control that belongs to the heading, set under it. Compact only. */
  below?: ReactNode
  /**
   * `display` is marketing scale, for the signed-out landing page.
   * `compact` is the in-app default: a 54px condensed headline reading
   * "PLAYERS" spent 300px of the fold restating the tab you just pressed,
   * which is what made these screens read as empty. Kalshi and Linear both
   * start their content within ~130px; this is how we get there.
   */
  size?: 'display' | 'compact'
  /** The meta line is a fact rather than an explanation, so phones keep it. */
  keepMeta?: boolean
}) {
  if (size === 'display') {
    return (
      <header className="page-head">
        <div className="grow">
          <h1 className="h1">{title}</h1>
          {meta && <p className="standfirst">{meta}</p>}
        </div>
        {aside}
      </header>
    )
  }
  return (
    <header className="page-head-compact">
      <div className="grow" style={{ minWidth: 0 }}>
        {/* A plain title is one line. A title that is itself a control sets
            its own wrapping, and must not be clipped: its hit area is taller
            than the type. */}
        <h1 className={typeof title === 'string' ? 'page-title truncate' : 'page-title'}>{title}</h1>
        {meta && <p className={`page-meta${keepMeta ? ' keep' : ''}`}>{meta}</p>}
        {below && <div className="page-below">{below}</div>}
      </div>
      {aside}
    </header>
  )
}

/**
 * A club badge. Falls back to nothing rather than a broken-image glyph — a
 * missing crest should cost the row nothing.
 */
export function Crest ({ code, size = 20, alt = '' }: {
  code: number | null | undefined
  size?: number
  alt?: string
}) {
  const [failed, setFailed] = useState(false)
  if (!code || failed) return <span className="crest-gap" style={{ width: size, height: size }} />
  return (
    <img
      className="crest"
      src={`https://resources.premierleague.com/premierleague/badges/50/t${code}.png`}
      width={size} height={size} alt={alt} loading="lazy" decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

/**
 * A club shirt, from FPL's own asset path. A kit belongs to a club, so unlike a
 * player photo it cannot go stale when he transfers. Goalkeepers wear a
 * different one, hence the suffix. If the image will not load, a plain shirt
 * stands in, so a slot never shows a broken-image glyph.
 */
export function Kit ({ code, gk = false, size = 34 }: {
  code: number | null | undefined
  gk?: boolean
  size?: number
}) {
  const [failed, setFailed] = useState(false)
  if (!code || failed) {
    return (
      <svg className="kit" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
        <path d="M16 5c2 4 14 4 16 0l11 6 4 11-8 4-3-5v22H12V21l-3 5-8-4 4-11z"
          fill="var(--kit-blank)" stroke="var(--edge)" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <img className="kit" width={size} height={size} alt="" loading="lazy" decoding="async"
      src={`https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${code}${gk ? '_1' : ''}-66.png`}
      onError={() => setFailed(true)} />
  )
}

export function Notice ({ kind = 'plain', children }: { kind?: 'plain' | 'error' | 'good' | 'warn'; children: ReactNode }) {
  return <div className={`notice ${kind === 'plain' ? '' : kind}`}>{children}</div>
}

export function Empty ({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Loading ({ rows = 6 }: { rows?: number }) {
  return (
    <div className="stack gap-8 mt-16" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        // Staggered start, so the column breathes as a run of rows rather than
        // as one block flashing in unison.
        <div key={i} className="skel" style={{ height: 44, animationDelay: `${i * 90}ms` }} />
      ))}
    </div>
  )
}

/**
 * One dialog primitive: a bottom sheet on phones, a centred card on desktop.
 * Closes on backdrop click and Escape, and traps scroll behind it.
 */
export function Sheet ({
  title, onClose, children, footer
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    // Move focus into the dialog and keep it there. Without this, the page
    // behind stays keyboard-reachable through a modal that is meant to have
    // taken over — you tab straight out of the sheet and into rows you can no
    // longer see, and a screen reader never learns the dialog opened. Focus
    // goes back where it came from on close so the keyboard doesn't lose its
    // place.
    const returnTo = document.activeElement as HTMLElement | null
    const FOCUSABLE =
      'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'
    const inPanel = () => Array.from(
      panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []
    ).filter(el => el.offsetParent !== null)

    // An autoFocus field inside the sheet has already claimed focus; don't
    // yank it back to the container and undo that.
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key !== 'Tab') return
      const items = inPanel()
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === panel.current)) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault(); first.focus()
      }
    }

    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
      returnTo?.focus?.()
    }
  }, [onClose])

  // Portalled to <body> on purpose. `position: fixed` is relative to the
  // nearest ancestor with a transform, filter or backdrop-filter — not always
  // the viewport — so a modal rendered in place can silently end up sized to
  // its parent and scrolled off screen.
  return createPortal(
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}
        ref={panel} tabIndex={-1}>
        <div className="sheet-head">
          <h2 className="h3">{title}</h2>
          <button className="btn quiet" onClick={onClose} aria-label="Close">Close</button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

/**
 * The search box over a player list.
 *
 * Every list in this app is 600 names long and the fastest way through one is
 * to type. `/` puts the cursor in the box from anywhere on the page and Escape
 * clears it — which matters most in the draft room, where the alternative is
 * finding a target with a mouse while a two-minute clock runs. The key is
 * printed on the field, because a shortcut nobody can see is a shortcut nobody
 * uses; it hides on touch, where there is no key to press.
 */
export function SearchField ({ value, onChange, placeholder }: {
  value: string
  onChange: (v: string) => void
  placeholder: string
}) {
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      } else if (e.key === 'Escape' && el === input.current) {
        onChange('')
        input.current?.blur()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onChange])

  return (
    <div className="search">
      <input ref={input} className="input" type="search" value={value}
        placeholder={placeholder} onChange={e => onChange(e.target.value)} />
      <kbd aria-hidden="true">/</kbd>
    </div>
  )
}

/** Filter strip used by every player list in the app. */
export function Segmented<T extends string> ({
  options, value, onChange
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  const strip = useRef<HTMLDivElement | null>(null)

  // The strip scrolls once it outgrows its column, and it starts at the left —
  // so a gameweek picker in April would open on GW1 with the selected cell off
  // the end, looking like the control had lost its selection. Bring it back
  // into view instead. Scoped to the strip: scrollIntoView on the element
  // would take the whole page with it.
  useEffect(() => {
    const el = strip.current
    const cell = el?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!el || !cell) return
    const left = cell.offsetLeft - (el.clientWidth - cell.offsetWidth) / 2
    el.scrollTo({ left: Math.max(0, left), behavior: 'auto' })
  }, [value, options.length])

  return (
    <div className="seg" role="group" ref={strip}>
      {options.map(o => (
        <button
          key={o.value}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Step through gameweeks, or jump to one.
 *
 * This used to be a Segmented strip with a cell per gameweek. That was fine in
 * August; by Christmas it was twenty cells in a header column, and on a phone
 * the strip pushed the whole page a thousand pixels wide — the team name and
 * the score scrolled off, and reaching GW 4 meant dragging sideways through
 * fifteen others. A season is thirty-eight of these, so the control has to be
 * the same size whichever one you are on: one back, one forward, and the
 * platform's own picker (a wheel on a phone) for anything further.
 */
export function GwStepper ({ value, options, onChange }: {
  value: number
  options: { id: number; note?: string }[]
  onChange: (gw: number) => void
}) {
  const i = options.findIndex(o => o.id === value)
  const prev = options[i - 1]
  const next = options[i + 1]
  const note = options[i]?.note
  return (
    <div className="gw-step" role="group" aria-label="Gameweek">
      <button type="button" aria-label="Previous gameweek" disabled={!prev}
        onClick={() => prev && onChange(prev.id)}>
        <IconChevron dir="left" />
      </button>
      <label className="gw-step-pick">
        <span className="gw-step-label">
          Gameweek {value}{note && <em>{note}</em>}
          <IconChevron dir="down" size={11} />
        </span>
        <select aria-label="Choose a gameweek" value={value}
          onChange={e => onChange(Number(e.target.value))}>
          {options.map(o => (
            <option key={o.id} value={o.id}>
              Gameweek {o.id}{o.note ? ` · ${o.note}` : ''}
            </option>
          ))}
        </select>
      </label>
      <button type="button" aria-label="Next gameweek" disabled={!next}
        onClick={() => next && onChange(next.id)}>
        <IconChevron dir="right" />
      </button>
    </div>
  )
}

/** Light or dark, in the header of every screen. Shows what you'd switch to. */
export function ThemeToggle () {
  const theme = useTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button type="button" className="theme-toggle" aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`} onClick={() => setTheme(next)}>
      {next === 'dark' ? <IconMoon /> : <IconSun />}
    </button>
  )
}

// --------------------------------------------------------------- icons ----
// Inline so there is no icon-font request and they inherit currentColor.

const stroke = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
}

export const IconDraft = () => (
  <svg viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="12" r="8" /><path d="M12 4v4M12 16v4M4 12h4M16 12h4" /></svg>
)
export const IconTeam = () => (
  <svg viewBox="0 0 24 24" {...stroke}><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" /><path d="M9 12l2 2 4-4" /></svg>
)
export const IconPlayers = () => (
  <svg viewBox="0 0 24 24" {...stroke}><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3 3-5 6-5s6 2 6 5" /><path d="M16 8h5M16 12h5M16 16h3" /></svg>
)
export const IconTrade = () => (
  <svg viewBox="0 0 24 24" {...stroke}><path d="M4 8h13l-3-3M20 16H7l3 3" /></svg>
)
export const IconTable = () => (
  <svg viewBox="0 0 24 24" {...stroke}><path d="M4 6h16M4 12h16M4 18h16M9 4v16" /></svg>
)
/* A ranked list: three rows with their order marked, so it reads as a table
   someone has *arranged* rather than the plain grid IconTable draws. */
export const IconPredict = () => (
  <svg viewBox="0 0 24 24" {...stroke}>
    <path d="M4 6h3M4 12h3M4 18h3M10 6h10M10 12h10M10 18h10" />
  </svg>
)

export const IconStar = ({ filled }: { filled?: boolean }) => (
  <svg viewBox="0 0 24 24" width="15" height="15"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.75L12 16.9l-5.2 2.7 1-5.75-4.2-4.1 5.8-.85z" />
  </svg>
)

/**
 * One chevron, four directions. Typographic arrows (→ ↑ ⇄) borrowed from the
 * character set never match the stroke weight of a drawn icon set, and the
 * mismatch is visible the moment they sit next to one.
 */
export const IconChevron = ({ dir = 'right', size = 15 }: {
  dir?: 'up' | 'down' | 'left' | 'right'
  size?: number
}) => {
  const turn = { right: 0, down: 90, left: 180, up: 270 }[dir]
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} aria-hidden="true"
      style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}

export const IconSun = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></svg>
)
export const IconMoon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" /></svg>
)
export const IconPlus = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" {...stroke} strokeWidth={2.2} aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
)

export const IconLock = () => (
  <svg viewBox="0 0 24 24" width="11" height="11" {...stroke}><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /></svg>
)

/**
 * The club, big, at the moment a player changes hands.
 *
 * This used to be the player's own photo. The Premier League only still serves
 * those from a legacy path — every current one 403s — and that legacy path is a
 * season behind: it had Gyökeres in a Brighton shirt after his move to Arsenal.
 * A fantasy app that shows you the wrong kit for the player you are about to
 * draft is worse than one that shows you no face at all. The crest is keyed on
 * the club in our own data, so it is right by construction.
 */
export function PlayerPortrait ({ badge }: { badge: number | null | undefined }) {
  return (
    <div className="portrait">
      <Crest code={badge} size={46} />
    </div>
  )
}

/**
 * A season in twenty pixels. Points per gameweek, drawn as a line — the shape
 * of a run is something a column of totals cannot show: who is climbing, who
 * peaked in September.
 *
 * Deliberately unlabelled and un-axed. At this size a scale would be noise;
 * the row already carries the exact number.
 */
export function Sparkline ({ values, width = 96, height = 26 }: {
  values: number[]
  width?: number
  height?: number
}) {
  if (values.length < 2) return <span className="spark-gap" style={{ width, height }} />

  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const step = width / (values.length - 1)
  const y = (v: number) => height - 2 - ((v - min) / span) * (height - 4)

  const points = values.map((v, i) => `${(i * step).toFixed(1)},${y(v).toFixed(1)}`)
  const last = values[values.length - 1]

  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
      role="img" aria-label={`Points by gameweek: ${values.join(', ')}`}>
      <polyline points={points.join(' ')} fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={(values.length - 1) * step} cy={y(last)} r="2" fill="currentColor" />
    </svg>
  )
}

export const IconChat = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5h16v11H9l-5 4z" />
  </svg>
)
