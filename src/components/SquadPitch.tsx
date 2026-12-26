import type { Position } from '../lib/types'
import { POSITIONS, countByPos, squadShape } from '../lib/types'
import { IconLock, Kit } from './ui'

export interface PitchPlayer {
  id: number
  name: string
  club: string | null
  position: Position
  /**
   * The club's Premier League code, which is what its kit image is filed
   * under. Optional: without it the slot simply has no shirt, which is how it
   * looked before.
   */
  kit?: number
}

/** The longest part of a name that has to stay on one line, in letters. An m or
    a w is counted as one and a half, because it is that wide. */
const longestWord = (name: string) =>
  Math.max(...name.split(/(?<=[-.])|\s/).map(w => w.length + (w.match(/[mw]/gi)?.length ?? 0) / 2))

/**
 * The squad as a shape rather than a list: 2/5/5/4 laid out on a pitch, empty
 * slots dashed until you fill them. During a draft it answers "what do I still
 * need?" at a glance, which a row of counters never quite does.
 *
 * This is the one big block of colour in the app. A player is his shirt, his
 * name on a white plate and his score under it; everything a slot can be
 * (selected, a candidate, locked, on the bench) is said on that plate.
 */
export default function SquadPitch ({
  // Without an explicit capacity the pitch draws the shape this squad actually
  // has: the floor at every position, plus the flex wherever its owner put it.
  // A fixed 2/5/5/4 would now draw an empty forward slot for a squad that has
  // legally spent its flex on a defender instead.
  players, capacity = squadShape(countByPos(players)), compact = false,
  onSelect, selected, canSwap, points, locked, subbedOut, bench, dim, note,
  bind, dragId, overId
}: {
  players: PitchPlayer[]
  /** Slots per position: the 2/5/5/4 squad by default, or 1/4/4/2 for an XI. */
  capacity?: Record<Position, number>
  compact?: boolean
  /** Supplied on the squad screen, where the pitch *is* the lineup editor. */
  onSelect?: (id: number) => void
  selected?: number | null
  canSwap?: (id: number) => boolean
  points?: (id: number) => number | undefined
  locked?: (id: number) => boolean
  /** Replaced off the bench: he stays in his slot, struck through, on nil. */
  subbedOut?: (id: number) => boolean
  /** On the bench rather than in the XI — drawn as an outline, not a block. */
  bench?: (id: number) => boolean
  /** Not a candidate for whatever is being chosen. Pushed back, not hidden. */
  dim?: (id: number) => boolean
  /**
   * A short caption on the slot — the consequence of choosing this one, where
   * that differs between candidates that otherwise look identical. Used on the
   * market screen to say which drops still land in the gameweek being played.
   */
  note?: (id: number) => string | undefined
  /** Props from useDragSwap that make a slot draggable and droppable. */
  bind?: (id: number) => Record<string, unknown>
  /** The slot currently being dragged, drawn as the hole it left. */
  dragId?: number | null
  /** The slot under the pointer that would take the drop. */
  overId?: number | null
}) {
  // Goalkeepers at the bottom, forwards at the top — the way a formation is drawn.
  const rows: Position[] = ['FWD', 'MID', 'DEF', 'GK']

  const total = players.length
  const cap = POSITIONS.reduce((n, p) => n + capacity[p], 0)

  // The viewBox is derived from the box's own aspect ratio rather than fixed at
  // 300×400, so the markings can be drawn 1:1 with no scaling. Cropping them to
  // fit — which is what the old fixed box did — sliced the penalty areas in half
  // and pushed the centre circle off the halfway line.
  const ratio = cap > 11 ? 0.86 : 0.76
  const W = 300
  const H = Math.round(W / ratio)
  const boxW = 150
  const boxH = Math.round(H * 0.15)
  const sixW = 70
  const sixH = Math.round(H * 0.06)

  return (
    <div className={`pitch ${cap > 11 ? 'is-squad' : 'is-xi'}${compact ? ' is-compact' : ''}`}
      aria-label={`Squad: ${total} of ${cap} players`}>
      {/* non-scaling-stroke keeps the markings a true hairline: min-height can
          push the box off its aspect ratio, and a scaled stroke would then be
          a different weight horizontally than vertically. */}
      <svg className="pitch-lines" viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none" vectorEffect="non-scaling-stroke" aria-hidden="true">
        <line x1="0" y1={H / 2} x2={W} y2={H / 2} />
        <circle cx={W / 2} cy={H / 2} r={W * 0.16} />
        <rect x={(W - boxW) / 2} y="0" width={boxW} height={boxH} />
        <rect x={(W - boxW) / 2} y={H - boxH} width={boxW} height={boxH} />
        <rect x={(W - sixW) / 2} y="0" width={sixW} height={sixH} />
        <rect x={(W - sixW) / 2} y={H - sixH} width={sixW} height={sixH} />
      </svg>

      <div className="pitch-rows">
        {rows.map(pos => {
          const owned = players.filter(p => p.position === pos)
          const empties = Math.max(0, capacity[pos] - owned.length)
          return (
            <div className={`pitch-row${owned.length + empties > 5 ? ' is-six' : ''}`} key={pos}>
              {owned.map(p => {
                const isSel = selected === p.id
                const swappable = canSwap?.(p.id) ?? false
                const isLocked = locked?.(p.id) ?? false
                const isSubbed = subbedOut?.(p.id) ?? false
                const isBench = bench?.(p.id) ?? false
                const isDim = dim?.(p.id) ?? false
                const noteText = note?.(p.id)
                const pts = points?.(p.id)
                const cls = ['slot', 'filled',
                  isSel && 'is-selected',
                  swappable && 'is-swappable',
                  isLocked && 'is-locked',
                  isSubbed && 'is-subbed',
                  isBench && 'is-bench',
                  isDim && 'is-dim',
                  noteText && 'is-noted',
                  dragId === p.id && 'is-dragging',
                  overId === p.id && 'is-over'].filter(Boolean).join(' ')

                // Drawn once, whether or not it can be tapped: a slot that
                // shows a score on your own squad and hides it on somebody
                // else's was two renderings of the same thing, and the second
                // one was quietly missing the number.
                const inner = (
                  <>
                    <Kit code={p.kit} gk={pos === 'GK'} size={compact ? 32 : 46} />
                    {/* A zero-width space after a full stop lets "B.Fernandes" break
                        at the initial instead of through the surname. */}
                    <span className="slot-name"
                      style={{ '--word': longestWord(p.name) } as React.CSSProperties}>{p.name.replace(/\.(?=\S)/g, '.\u200b')}</span>
                    {/* The one thing the pitch could not say before: this man
                        did not play, and the bench has already covered him. */}
                    {isSubbed && <span className="slot-sub">Subbed off</span>}
                    {noteText && <span className="slot-note">{noteText}</span>}
                    {pts !== undefined
                      ? <span className="slot-pts num">{pts}{isLocked && <IconLock />}</span>
                      : !compact && !noteText && <span className="slot-club">{p.club ?? ''}</span>}
                  </>
                )

                // A button only where it does something. On screens that use
                // the pitch as a diagram this stays a div, so nothing offers
                // an interaction it cannot honour. A locked player is *not*
                // disabled: he can no longer be moved, but he is the one you
                // most want to open, because his points have started arriving.
                // With a drag bound, the press is the gesture and the tap
                // falls out of it — onClick as well would fire a second time on
                // pointerup and reopen the sheet the drop just closed.
                return onSelect ? (
                  <button type="button" className={cls} key={p.id}
                    aria-pressed={isSel}
                    disabled={isDim}
                    title={`${p.name} · ${p.club ?? ''}`}
                    {...(bind
                      ? {
                          ...bind(p.id),
                          // bind() only hears pointers; the keyboard opens him too.
                          onKeyDown: (e: React.KeyboardEvent) => {
                            if (e.key !== 'Enter' && e.key !== ' ') return
                            e.preventDefault()
                            onSelect(p.id)
                          }
                        }
                      : { onClick: () => onSelect(p.id) })}>
                    {inner}
                  </button>
                ) : (
                  <div className={cls} key={p.id} title={`${p.name} · ${p.club ?? ''}`}>
                    {inner}
                  </div>
                )
              })}
              {Array.from({ length: empties }, (_, i) => (
                // An empty slot is an absence. Repeating "DEF" down a column
                // of dashed boxes turns the pitch into a form; a single mark
                // says "nobody here yet" and lets the filled slots carry the
                // reading.
                <div className="slot" key={`${pos}-${i}`} role="img" aria-label={`Empty ${pos}`}>
                  <span className="slot-dot" />
                </div>
              ))}
            </div>
          )
        })}
      </div>

      <style>{`
        .pitch {
          position: relative;
          /* The ratio is a floor, not a cage: the spacer below asks for the
             ratio's height, the rows ask for what they need, and the one grid
             cell takes whichever is taller. A name that wraps grows the pitch
             rather than losing half its letters. */
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          border-radius: var(--r-lg);
          background: repeating-linear-gradient(
            var(--grass) 0 12.5%, var(--grass-2) 12.5% 25%);
          overflow: hidden;
        }
        .pitch.is-xi { padding: 10px 8px; }
        .pitch.is-squad { padding: 12px 8px; }
        .pitch::before {
          content: '';
          grid-area: 1 / 1;
          width: 0;
          align-self: start;
        }
        .pitch.is-xi::before { padding-top: 125%; }
        .pitch.is-squad::before { padding-top: 112%; }
        .pitch-lines {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          fill: none;
          stroke: var(--grass-line);
          stroke-width: 1.5;
          pointer-events: none;
        }
        .pitch-lines > * { vector-effect: non-scaling-stroke; }
        .pitch-rows {
          position: relative;
          grid-area: 1 / 1;
          display: flex;
          flex-direction: column;
          justify-content: space-around;
          gap: 10px;
        }
        .pitch-row {
          display: flex;
          justify-content: center;
          /* Never wrap: a five-slot row breaking to 4+1 draws a different
             formation. The slots shrink instead. */
          flex-wrap: nowrap;
          gap: 6px;
        }
        .slot {
          --plate: var(--plate-base);
          --plate-fg: var(--fg);
          container-type: inline-size;
          flex: 1 1 0;
          min-width: 0;
          max-width: 88px;
          padding: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          border: 0;
          border-radius: 8px;
          background: transparent;
          transition: opacity .2s var(--ease);
        }
        .pitch.is-compact .slot { max-width: 72px; }
        /* An unfolded iPhone Duo or a small tablet: more pitch than the players
           would fill at phone size, so it is wider than it is long and they grow. */
        @media (min-width: 600px) and (max-width: 879px) and (min-height: 481px) {
          .pitch.is-xi::before { padding-top: 98%; }
          .pitch.is-xi .pitch-row { gap: 14px; }
          .pitch.is-xi .slot { max-width: 108px; }
          .pitch.is-xi .kit { width: 58px; height: 58px; }
          .pitch.is-xi .slot-name { --name: 13px; }
        }
        @media (min-width: 1000px) {
          .pitch.is-xi { padding: 16px 24px; }
          .pitch.is-xi .pitch-row { gap: 18px; }
          .pitch.is-xi .slot { max-width: 104px; }
          .pitch.is-xi .kit { width: 58px; height: 58px; }
          .pitch.is-xi .slot-name { --name: 13px; }
        }
        button.slot { font: inherit; color: inherit; cursor: pointer; }
        button.slot:disabled { cursor: default; }
        button.slot:focus-visible { outline: 3px solid #FFFFFF; outline-offset: 2px; }
        .slot-name {
          /* Never shrunk: a flex child that may shrink cuts a line of text
             through the middle instead of ending it. */
          flex: none;
          width: 100%;
          margin-top: 2px;
          padding: 3px;
          border-radius: 6px;
          background: var(--plate);
          color: var(--plate-fg);
          /* As big as it goes without breaking a word: --word is the longest run
             of letters in his name, and a letter averages .58 of the type size. */
          --name: 11.5px;
          font-size: clamp(7.5px, calc((100cqw - 4px) / (var(--word, 8) * .58)), var(--name));
          font-weight: 650;
          line-height: 1.15;
          letter-spacing: -.02em;
          text-align: center;
          overflow: hidden;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow-wrap: break-word;
        }
        .pitch.is-compact .slot-name { --name: 10.5px; padding: 3px 1px; }
        /* Six across is as tight as a squad gets: the flex spent in midfield. */
        .pitch-row.is-six { gap: 4px; }
        .pitch-row.is-six .slot-name { --name: 11px; letter-spacing: -.035em; padding: 3px 1px; }
        .slot-name:not(:last-child) { border-radius: 6px 6px 0 0; }
        /* Score, club or caption: whatever the slot has to say under the name. */
        .slot-pts, .slot-club, .slot-sub, .slot-note {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          width: 100%;
          padding: 1px 2px;
          background: var(--plate-deep);
          color: #FFFFFF;
          font-size: 12.5px;
          line-height: 1.4;
          font-weight: 700;
        }
        .slot-club, .slot-sub, .slot-note { font-size: 11px; font-weight: 600; }
        .slot > :last-child:not(.slot-name, .slot-dot) { border-radius: 0 0 6px 6px; }
        /* Where this one can go: a white ring round the whole player. */
        .slot.is-swappable { box-shadow: 0 0 0 2px #FFFFFF; }
        /* The one you chose, and the slot a drag would land on. */
        .slot.is-selected, .slot.is-over {
          --plate: #FFD84D;
          --plate-fg: #13211C;
          box-shadow: 0 0 0 3px #FFD84D;
        }
        /* On the bench: a tinted plate and a quieter shirt. */
        .slot.is-bench { --plate: var(--plate-bench); }
        .slot.is-bench .kit { opacity: .72; }
        /* Not a candidate. Still drawn, because "why can't I drop a defender"
           is answered by seeing the defenders sitting there faded. */
        .slot.is-dim { opacity: .38; }
        /* The hole a drag came out of. */
        .slot.is-dragging { opacity: .3; }
        .slot.is-locked { --plate: var(--plate-locked); }
        /* Struck through rather than dimmed: his nil has been covered. */
        .slot.is-subbed .slot-name { text-decoration: line-through; --plate-fg: var(--fg-3); }
        .slot.is-subbed .kit { opacity: .55; }
        /* The drop that is still open to you for the week being played. */
        .slot-note { background: #FFD84D; color: #13211C; }
        .slot-dot {
          width: 34px;
          height: 34px;
          border: 2px dashed rgba(255, 255, 255, .6);
          border-radius: 50%;
        }
        @media (max-width: 360px) {
          .pitch-row { gap: 4px; }
          .slot-name { --name: 11px; }
        }
      `}</style>
    </div>
  )
}
