import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as api from '../lib/api'
import { useDragSwap } from '../lib/drag'
import { useToast } from '../lib/toast'
import { useLeague } from '../components/LeagueLayout'
import { Eyebrow, GwStepper, IconChevron, IconLock, Kit, Loading, Notice, PageHead, Sheet } from '../components/ui'
import SquadPitch from '../components/SquadPitch'
import PlayerSheet from '../components/PlayerSheet'
import { useCrests } from '../lib/images'
import { availability, gwFixtureLabel, kickoffLabel, xiProblem } from '../lib/format'
import { FORMATIONS, POSITIONS, canSubIn, countByPos, formationLabel, xiShape } from '../lib/types'
import type { PosCount, SquadPlayer, Standing } from '../lib/types'

export default function Squad () {
  const { memberId } = useParams()
  const navigate = useNavigate()
  const { league, members, me, gameweeks, currentGw, nextGw } = useLeague()
  const { fail } = useToast()
  const crests = useCrests()

  const viewing = members.find(m => m.id === memberId) ?? me
  const isMine = viewing.id === me.id

  const [gw, setGw] = useState(currentGw)
  const [squad, setSquad] = useState<SquadPlayer[] | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  // Whose squad: the list behind the team name. The standings ride along so
  // choosing a squad is also a look at the table, but they are garnish — if
  // they fail to load the list is still every team by name.
  const [picking, setPicking] = useState(false)
  const [standings, setStandings] = useState<Standing[]>([])
  const [gwScores, setGwScores] = useState<{ member_id: string; gw: number; points: number }[]>([])
  useEffect(() => {
    api.getStandings(league.id).then(setStandings).catch(() => {})
    api.getMemberScores(league.id).then(setGwScores).catch(() => {})
  }, [league.id])
  // A gameweek that has kicked off keeps the shape it kicked off with, so this
  // decides whether a substitution may change the formation or only fill a
  // like-for-like slot. See 19_flex_formations.sql.
  const [frozen, setFrozen] = useState(false)

  // Where this team sits in the league. A nicety beside the squad, so a failure
  // here just leaves the line out.
  const place = useMemo(() => {
    const mine = standings.find(s => s.member_id === viewing.id)
    if (!mine) return null
    const rank = standings.filter(s => s.total_points > mine.total_points).length + 1
    const level = standings.some(s => s !== mine && s.total_points === mine.total_points)
    const gap = standings[0].total_points - mine.total_points
    const at = `${level ? 'Level ' : ''}${ordinal(rank)}`
    return gap > 0 ? `${at}, ${gap} behind the leader` : `${at} in the league`
  }, [standings, viewing.id])

  const load = useCallback(async () => {
    // ensure_lineup is idempotent; calling it here means a squad always has a
    // lineup to show, even for a gameweek nobody has opened yet.
    if (isMine) await api.ensureLineup(viewing.id, gw).catch(() => {})
    const [rows, started] = await Promise.all([
      api.getSquad(viewing.id, gw), api.gwStarted(gw)])
    setSquad(rows)
    setFrozen(started)
  }, [viewing.id, gw, isMine])

  useEffect(() => { setSquad(null); setOpenId(null); load().catch(fail) }, [load, fail])

  const starters = useMemo(
    () => (squad ?? []).filter(p => p.lineup_status === 'starter'), [squad])
  const bench = useMemo(
    () => (squad ?? []).filter(p => p.lineup_status !== 'starter')
      .sort((a, b) => (a.bench_priority ?? 99) - (b.bench_priority ?? 99)), [squad])

  // The score is the XI *after* automatic substitutions — a starter who has
  // been replaced scores nothing here and the substitute who replaced him
  // scores instead. This used to be a plain sum of the eleven starters, which
  // disagreed with the league table by however much the bench had covered:
  // 48 here against 61 there, for the same squad in the same gameweek.
  const gwPoints = useMemo(
    () => (squad ?? [])
      .filter(p => (p.lineup_status === 'starter' && !p.subbed_out) || p.subbed_in)
      .reduce((n, p) => n + p.gw_points, 0),
    [squad])

  // The formation, which is now a fact about the lineup rather than a constant.
  const xi = useMemo(() => countByPos(starters), [starters])

  const nameById = useMemo(
    () => new Map((squad ?? []).map(p => [p.player_id, p.web_name])), [squad])
  const subCount = useMemo(
    () => (squad ?? []).filter(p => p.subbed_in).length, [squad])
  const problem = squad ? xiProblem(starters) : null
  // Over, as opposed to merely begun. Both are frozen, but only one of them
  // still has football left to swap a player into.
  const played = gw < currentGw

  async function persist (next: SquadPlayer[]) {
    const nextStarters = next.filter(p => p.lineup_status === 'starter')
    const nextBench = next.filter(p => p.lineup_status !== 'starter')
      .sort((a, b) => (a.bench_priority ?? 99) - (b.bench_priority ?? 99))
    setSaving(true)
    try {
      await api.setLineup(league.id, gw,
        nextStarters.map(p => p.player_id), nextBench.map(p => p.player_id))
    } catch (err) {
      fail(err)
      await load()          // server said no; show the truth
    } finally { setSaving(false) }
  }

  /**
   * Can this substitute come on for that starter? Same position always can, and
   * that is the only swap a gameweek already under way accepts: it keeps the
   * shape it kicked off with. Otherwise the formation it would leave has to be
   * one you are allowed to field.
   */
  const canSub = useCallback((starter: SquadPlayer, sub: SquadPlayer) =>
    starter.position === sub.position ||
    (!frozen && canSubIn(xi, starter.position, sub.position)), [frozen, xi])

  /**
   * The eleven this squad would field in a given shape, or null if it can't
   * field it at all.
   *
   * Reaching a formation by swapping one man at a time works and is still how
   * you do it on the pitch, but it makes you solve for the route: 4-4-2 to
   * 5-2-3 is two swaps through 5-3-2, and picking the wrong first one leaves
   * you at a shape the next swap is refused from. Naming the destination is the
   * thing a manager actually wants, so this computes the whole XI at once.
   *
   * Locked men are the only real difficulty. One whose match has kicked off
   * cannot cross the line in either direction, so a locked starter is in the XI
   * whatever you pick and a locked substitute is out of it whatever you pick —
   * which is what makes some shapes unreachable on a Sunday and is why this
   * returns null rather than an approximation. Everyone else is free, and is
   * taken current starters first so that changing shape moves as few players as
   * it can: go 4-4-2 to 4-3-3 and your back four and your two forwards stay
   * exactly where they were.
   */
  const xiFor = useCallback((shape: PosCount): SquadPlayer[] | null => {
    if (!squad) return null
    const picked: SquadPlayer[] = []
    for (const pos of POSITIONS) {
      const at = squad.filter(p => p.position === pos)
      const fixed = at.filter(p => p.locked && p.lineup_status === 'starter')
      if (fixed.length > shape[pos]) return null
      const free = at.filter(p => !p.locked).sort((a, b) =>
        Number(b.lineup_status === 'starter') - Number(a.lineup_status === 'starter') ||
        (a.bench_priority ?? 0) - (b.bench_priority ?? 0))
      const want = shape[pos] - fixed.length
      if (free.length < want) return null
      picked.push(...fixed, ...free.slice(0, want))
    }
    return picked
  }, [squad])

  /** Every shape in the band, and whether this squad can be put into it today. */
  const shapes = useMemo(
    () => FORMATIONS.map(f => ({ shape: f, label: formationLabel(f), can: !!xiFor(f) })),
    [xiFor])

  /** Put the XI into this shape. */
  function reshape (shape: PosCount) {
    const picked = xiFor(shape)
    if (!picked) return
    const starting = new Set(picked.map(p => p.player_id))
    // Whoever was already a substitute keeps his place in the order, and
    // whoever has just been dropped into it joins at the back. Bench order is a
    // decision in its own right, and changing formation is not a reason to
    // throw away the one you made.
    const order = squad!
      .filter(p => !starting.has(p.player_id))
      .sort((a, b) =>
        Number(a.lineup_status === 'starter') - Number(b.lineup_status === 'starter') ||
        (a.bench_priority ?? 99) - (b.bench_priority ?? 99))
      .map(p => p.player_id)

    const next = squad!.map(p => starting.has(p.player_id)
      ? { ...p, lineup_status: 'starter' as const, bench_priority: null }
      : { ...p, lineup_status: 'substitute' as const,
          bench_priority: order.indexOf(p.player_id) + 1 })
    setSquad(next)
    setOpenId(null)
    void persist(next)
  }

  /** Swap a starter with a bench player: he comes on, that one goes off. */
  function swap (aId: number, bId: number) {
    const a = squad!.find(p => p.player_id === aId)!
    const b = squad!.find(p => p.player_id === bId)!
    const [starter, sub] = a.lineup_status === 'starter' ? [a, b] : [b, a]

    const next = squad!.map(p => {
      if (p.player_id === starter.player_id) {
        return { ...p, lineup_status: 'substitute' as const, bench_priority: sub.bench_priority }
      }
      if (p.player_id === sub.player_id) {
        return { ...p, lineup_status: 'starter' as const, bench_priority: null }
      }
      return p
    })
    setSquad(next)
    setOpenId(null)
    void persist(next)
  }

  /** Drop one bench player onto another: he takes that slot, the rest shuffle. */
  function reorderBench (fromId: number, toId: number) {
    const order = bench.map(p => p.player_id)
    const from = order.indexOf(fromId)
    const to = order.indexOf(toId)
    if (from === -1 || to === -1 || from === to) return
    order.splice(to, 0, ...order.splice(from, 1))
    const next = squad!.map(p => {
      const idx = order.indexOf(p.player_id)
      return idx === -1 ? p : { ...p, bench_priority: idx + 1 }
    })
    setSquad(next)
    void persist(next)
  }

  /**
   * What a drag would do, if anything. Bench onto bench reorders; across the
   * line it is a substitution, which needs both men free and has to leave a
   * legal shape behind — the same rule the player sheet applies, asked from
   * the other end.
   */
  const canDropOn = useCallback((fromId: number, toId: number) => {
    const a = (squad ?? []).find(p => p.player_id === fromId)
    const b = (squad ?? []).find(p => p.player_id === toId)
    if (!a || !b || !isMine || a.locked || b.locked) return false
    const aStart = a.lineup_status === 'starter'
    const bStart = b.lineup_status === 'starter'
    if (!aStart && !bStart) return true
    if (aStart && bStart) return false
    return canSub(aStart ? a : b, aStart ? b : a)
  }, [squad, isMine, canSub])

  const onDropOn = useCallback((fromId: number, toId: number) => {
    const a = (squad ?? []).find(p => p.player_id === fromId)
    const b = (squad ?? []).find(p => p.player_id === toId)
    if (!a || !b) return
    if (a.lineup_status !== 'starter' && b.lineup_status !== 'starter') {
      reorderBench(fromId, toId)
    } else {
      swap(fromId, toId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [squad])

  const { drag, bind } = useDragSwap({
    canDrop: canDropOn,
    onDrop: onDropOn,
    onTap: setOpenId,
    locked: id => !isMine || !!(squad ?? []).find(p => p.player_id === id)?.locked
  })

  /**
   * Can this substitute move a place? The bench order is what decides who
   * covers a blank, so it is part of the lineup and locks the way the rest of
   * it does: a man whose match has kicked off cannot be moved past another man
   * whose match has kicked off. That would be choosing the substitution after
   * watching the football. Two who are both still to play may swap all week —
   * neither of them can come on, so nothing about the week turns on it.
   *
   * Mirrors the check in set_lineup(); see 20_settled_subs.sql.
   */
  const canMoveBench = (i: number, dir: -1 | 1) => {
    const a = bench[i]
    const b = bench[i + dir]
    return !!a && !!b && !(a.locked && b.locked)
  }

  function moveBench (playerId: number, dir: -1 | 1) {
    const order = bench.map(p => p.player_id)
    const i = order.indexOf(playerId)
    const j = i + dir
    if (j < 0 || j >= order.length || !canMoveBench(i, dir)) return
    ;[order[i], order[j]] = [order[j], order[i]]
    const next = squad!.map(p => {
      const idx = order.indexOf(p.player_id)
      return idx === -1 ? p : { ...p, bench_priority: idx + 1 }
    })
    setSquad(next)
    void persist(next)
  }

  /**
   * Who could take this player's place: the other side of the line, movable,
   * and leaving a formation you are allowed to field.
   */
  const swapTargets = (p: SquadPlayer) => (squad ?? []).filter(o => {
    if (o.player_id === p.player_id || o.locked) return false
    const pStart = p.lineup_status === 'starter'
    if ((o.lineup_status === 'starter') === pStart) return false
    return canSub(pStart ? p : o, pStart ? o : p)
  })

  /** The formation a cross-position substitution would leave, or nothing. */
  const shapeAfter = (starter: SquadPlayer, sub: SquadPlayer) =>
    starter.position === sub.position
      ? undefined
      : formationLabel({ ...xi, [starter.position]: xi[starter.position] - 1,
                              [sub.position]: xi[sub.position] + 1 })

  const opened = squad?.find(p => p.player_id === openId) ?? null
  const crestOf = (p: SquadPlayer) => crests.shortCode.get(p.club_short ?? '')

  // Every gameweek the league has scored, plus the one being built.
  //
  // This used to offer the current gameweek and the next one and nothing else,
  // which quietly made the season unreadable: a played gameweek keeps the XI it
  // kicked off with — that is the whole point of the freeze in
  // 16_signings_next_week.sql — and there was no way to look at it. member_squad
  // takes any gameweek and always could; only the picker was short.
  //
  // Scoring start is the floor because gameweeks before it are not part of this
  // league's season, and min() with the current one keeps the control honest if
  // scoring hasn't begun yet.
  const firstGw = Math.min(league.scoring_start_gw, currentGw)
  const gwOptions = useMemo(() => {
    const ids = gameweeks
      .map(g => g.id)
      .filter(id => id >= firstGw && id <= Math.max(currentGw, nextGw))
      .sort((a, b) => a - b)
    return (ids.length ? ids : [currentGw]).map(id => ({
      id, note: id === currentGw ? 'live' : id > currentGw ? 'next' : undefined
    }))
  }, [gameweeks, firstGw, currentGw, nextGw])

  const who = isMine ? null : `Managed by ${viewing.profiles?.name ?? 'a manager'}`
  const editable = isMine && !frozen

  // Every team, in table order once the table is in; you first until then.
  const pickRows = useMemo(() => {
    const rankOf = new Map(standings.map((r, i) => [r.member_id, i + 1]))
    const totalOf = new Map(standings.map(r => [r.member_id, r.total_points]))
    const gwOf = new Map(gwScores.filter(x => x.gw === gw).map(x => [x.member_id, x.points]))
    return members
      .map(m => ({ m, rank: rankOf.get(m.id), total: totalOf.get(m.id), gwPts: gwOf.get(m.id) }))
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) ||
        Number(b.m.id === me.id) - Number(a.m.id === me.id))
  }, [members, standings, gwScores, gw, me.id])

  return (
    <div className="page">
      <div className="squad-grid">
        <div className="squad-head">
          <PageHead
            title={members.length > 1
              // The name is the switch. A strip of every team under the header was
              // a second sideways-scrolling track on a phone, with most of the
              // names cut off; the heading already says whose squad this is, so
              // it is the thing you press to change it.
              ? <button type="button" className="title-pick" aria-haspopup="dialog"
                  aria-label={`${viewing.team_name} — switch squad`}
                  onClick={() => setPicking(true)}>
                  {/* The chevron is set in the line, after the last word, so it
                      stays with the name however the name wraps. */}
                  <span className="title-pick-name">
                    {viewing.team_name}{'\u00a0'}<IconChevron dir="down" size={13} />
                  </span>
                </button>
              : viewing.team_name}
            meta={[who, place].filter(Boolean).join(' · ') || undefined}
            keepMeta
            aside={
              <div style={{ textAlign: 'right', flex: 'none' }}>
                <div className="figure squad-score">{gwPoints}</div>
                <div className="tiny muted" style={{ whiteSpace: 'nowrap', marginTop: 4 }}>
                  {subCount > 0
                    ? `pts · ${subCount} auto sub${subCount > 1 ? 's' : ''}`
                    : 'points'}
                </div>
              </div>
            } />
          <div className="between squad-controls">
            {gwOptions.length > 1
              ? <GwStepper value={gw} onChange={setGw} options={gwOptions} />
              : <div className="eyebrow">Gameweek {gw}</div>}
            {/* On a phone the formation is one line with the platform's picker
                behind it, so nothing stands between the header and the pitch.
                A wide screen has room to lay all eight out. */}
            {starters.length > 0 && (
              <label className="shape-pick">
                <span>{formationLabel(xi)}</span>
                {editable && <>
                  <b>Change</b>
                  <select aria-label="Formation" value={formationLabel(xi)} disabled={saving}
                    onChange={e => {
                      const to = shapes.find(s => s.label === e.target.value)
                      if (to) reshape(to.shape)
                    }}>
                    {/* An unfinished XI is in no legal shape; say so rather than
                        showing the first option as if it were chosen. */}
                    {!shapes.some(s => s.label === formationLabel(xi)) && (
                      <option value={formationLabel(xi)} disabled>{formationLabel(xi)}</option>
                    )}
                    {shapes.map(s => (
                      <option key={s.label} value={s.label} disabled={!s.can}>{s.label}</option>
                    ))}
                  </select>
                </>}
              </label>
            )}
          </div>
          {isMine && problem && (squad?.length ?? 0) > 0 && (
            <div className="mt-8"><Notice kind="warn">
              {problem}. An XI is 1 GK, 3–5 DEF, 2–5 MID and 1–3 FWD.
            </Notice></div>
          )}
        </div>

        {/* The XI is drawn once, and the drawing is the control: a tap opens the
            player, his fixture, how he scored, and the substitution if he can
            still be moved. */}
        <div className="squad-pitch">
          {squad === null ? <Loading rows={8} /> : squad.length === 0 ? (
            <Notice>This squad will fill up once the draft is done.</Notice>
          ) : (
            <>
              <SquadPitch
                capacity={xiShape(xi)}
                players={starters.map(p => ({
                  id: p.player_id, name: p.web_name, club: p.club_short,
                  position: p.position, kit: crestOf(p)
                }))}
                onSelect={setOpenId}
                bind={bind}
                dragId={drag.id}
                overId={drag.over}
                locked={id => !!squad.find(x => x.player_id === id)?.locked}
                points={id => squad.find(x => x.player_id === id)?.gw_points}
                subbedOut={id => !!squad.find(x => x.player_id === id)?.subbed_out}
              />
              {/* The bench on a phone: a tray along the touchline, in the order
                  the substitutes would come on. */}
              <div className="bench-tray">
                <Eyebrow>Bench, in order</Eyebrow>
                <div className="bench-row">
                  {bench.map((p, i) => (
                    <button type="button" key={p.player_id}
                      className={['bench-man', drag.id === p.player_id && 'is-dragging',
                        drag.over === p.player_id && 'is-over'].filter(Boolean).join(' ')}
                      aria-label={`${p.web_name}, substitute ${i + 1}, ${p.gw_points} points`}
                      {...bind(p.player_id)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(p.player_id) }
                      }}>
                      <span data-drag-handle>
                        <Kit code={crestOf(p)} gk={p.position === 'GK'} size={36} />
                      </span>
                      <span className="bench-name">{p.web_name}</span>
                      <span className="tiny muted num">
                        {p.subbed_in ? `On · ${p.gw_points}` : p.gw_points}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="squad-side">
          {!!squad?.length && (
            <>
              {editable && (
                <div className="seg formations" role="group" aria-label="Formation">
                  {shapes.map(s => (
                    <button key={s.label}
                      aria-pressed={s.label === formationLabel(xi)}
                      disabled={saving || !s.can}
                      title={s.can
                        ? `Play ${s.label}`
                        : `${s.label} isn’t reachable now. Too many of your players have already kicked off to move into it.`}
                      onClick={() => reshape(s.shape)}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
              {editable && shapes.some(s => !s.can) && (
                <p className="tiny muted">
                  The shapes you can’t pick need players who have already kicked
                  off to change places. They open up again next gameweek.
                </p>
              )}

              <div className="bench-list">
                <Eyebrow>Bench, in order</Eyebrow>
                <ul className="list">
                  {bench.map((p, i) => (
                    <PlayerRow key={p.player_id} p={p} crest={crestOf(p)}
                      note={p.subbed_in
                        ? `On for ${nameById.get(p.sub_partner ?? -1) ?? 'a starter'}`
                        : undefined}
                      lead={<span className="num tiny muted" style={{ width: 12 }}>{i + 1}</span>}
                      bind={isMine && !p.locked ? bind : undefined}
                      dragging={drag.id === p.player_id}
                      over={drag.over === p.player_id}
                      onTap={() => setOpenId(p.player_id)}
                      trailing={isMine ? (
                        <span className="row-aside">
                          <button className="nudge" aria-label={`Move ${p.web_name} up the bench`}
                            disabled={i === 0 || saving || !canMoveBench(i, -1)}
                            title={i > 0 && !canMoveBench(i, -1)
                              ? 'Both matches have kicked off, so this order is settled.'
                              : undefined}
                            onClick={() => moveBench(p.player_id, -1)}><IconChevron dir="up" size={13} /></button>
                          <button className="nudge" aria-label={`Move ${p.web_name} down the bench`}
                            disabled={i === bench.length - 1 || saving || !canMoveBench(i, 1)}
                            title={i < bench.length - 1 && !canMoveBench(i, 1)
                              ? 'Both matches have kicked off, so this order is settled.'
                              : undefined}
                            onClick={() => moveBench(p.player_id, 1)}><IconChevron dir="down" size={13} /></button>
                        </span>
                      ) : undefined} />
                  ))}
                </ul>
              </div>

              {saving && <div className="tiny muted" role="status">Saving…</div>}

              {/* The rules you cannot see, after the thing they apply to. */}
              {isMine && !problem && (
                played
                  ? <Notice>
                      Gameweek {gw} has been played, and this is the {formationLabel(xi)} it
                      was scored in. Pick your formation in{' '}
                      <button className="rules-link" onClick={() => setGw(nextGw)}>
                        gameweek {nextGw}
                      </button>.
                    </Notice>
                  : frozen
                    ? <Notice>
                        Gameweek {gw} has kicked off, so it keeps its {formationLabel(xi)}.
                        Like-for-like swaps still go through until each player’s own
                        match starts; change shape in a gameweek that hasn’t begun.{' '}
                        <Link className="rules-link" to="/rules#lineups">How locking works</Link>
                      </Notice>
                    : <Notice>
                        Tap a player to swap him, or drag a substitute onto the man he
                        replaces. Each player locks when his own match kicks off, in that
                        gameweek only.{' '}
                        <Link className="rules-link" to="/rules#squad">Which shapes are legal?</Link>
                      </Notice>
              )}
              <p className="tiny muted">
                If a starter doesn’t play, the first eligible substitute in this order
                takes his place automatically, once that starter’s match is over.
                {frozen && ' A substitute whose own match has started keeps his place'
                  + ' in the order.'}
              </p>
            </>
          )}

          {members.length > 1 && (
            <div className="squad-tabs">
              <Eyebrow>Squads</Eyebrow>
              <div className="seg" role="group" aria-label="Whose squad">
                {members.map(m => (
                  <button key={m.id} aria-pressed={m.id === viewing.id}
                    onClick={() => navigate(m.id === me.id
                      ? `/l/${league.id}/team`
                      : `/l/${league.id}/team/${m.id}`)}>
                    {m.id === me.id ? 'You' : m.team_name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* What you are holding. Rendered at the root so no ancestor's overflow or
          stacking context can clip it out of the drag. */}
      {drag.id !== null && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {squad?.find(p => p.player_id === drag.id)?.web_name}
        </div>
      )}

      {picking && (
        <Sheet title="Squads" onClose={() => setPicking(false)}>
          <div className="pick-cols tiny muted" aria-hidden="true">
            <span className="grow">Team</span>
            <span className="pick-num">GW {gw}</span>
            <span className="pick-num">Total</span>
          </div>
          <ul className="list">
            {pickRows.map(r => (
              <li key={r.m.id}>
                <button
                  className={`list-row pick-row-btn${r.m.id === viewing.id ? ' is-selected' : ''}`}
                  aria-current={r.m.id === viewing.id ? 'true' : undefined}
                  onClick={() => {
                    setPicking(false)
                    navigate(r.m.id === me.id
                      ? `/l/${league.id}/team`
                      : `/l/${league.id}/team/${r.m.id}`)
                  }}>
                  <span className="num pick-rank">{r.rank ?? '–'}</span>
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="row" style={{ minWidth: 0 }}>
                      <span className="name truncate">{r.m.team_name}</span>
                      {r.m.id === me.id && <span className="you-tag">You</span>}
                    </span>
                    <span className="tiny muted truncate" style={{ display: 'block', marginTop: 2 }}>
                      {r.m.profiles?.name ?? 'Manager'}
                    </span>
                  </span>
                  <span className="num pick-num muted">{r.gwPts ?? '–'}</span>
                  <span className="num pick-num pick-total">{r.total ?? '–'}</span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}

      {opened && (
        <PlayerSheet
          p={opened} gw={gw} isMine={isMine} busy={saving}
          crestOf={crestOf}
          bench={isMine && opened.lineup_status !== 'starter' ? (() => {
            const i = bench.findIndex(p => p.player_id === opened.player_id)
            return {
              up: i > 0 && canMoveBench(i, -1),
              down: i < bench.length - 1 && canMoveBench(i, 1),
              move: (dir: -1 | 1) => moveBench(opened.player_id, dir)
            }
          })() : undefined}
          swapTargets={swapTargets(opened)}
          swapNote={other => opened.lineup_status === 'starter'
            ? shapeAfter(opened, other)
            : shapeAfter(other, opened)}
          onSwap={other => swap(opened.player_id, other)}
          onClose={() => setOpenId(null)} />
      )}

      <style>{`
        .squad-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          grid-template-areas: 'head' 'pitch' 'side';
        }
        .squad-head { grid-area: head; min-width: 0; }
        .squad-pitch { grid-area: pitch; min-width: 0; }
        .squad-side { grid-area: side; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; margin-top: 20px; align-content: start; }
        .squad-side > .seg, .squad-side > div > .seg { width: 100%; }
        .squad-head .page-head-compact { padding-bottom: 4px; }
        .squad-score { font-size: clamp(46px, 12vw, 72px); }
        .squad-controls { padding-bottom: 12px; min-height: 48px; }

        .shape-pick {
          position: relative;
          display: inline-flex;
          gap: 8px;
          padding: 8px 0;
          font-size: 14px;
          font-weight: 600;
          color: var(--fg-2);
          white-space: nowrap;
        }
        .shape-pick b { font-weight: 650; color: var(--uv); }
        .shape-pick select {
          position: absolute; inset: 0; width: 100%; height: 100%;
          opacity: 0; cursor: pointer; font-size: 16px;
        }
        .shape-pick:focus-within { outline: 2px solid var(--uv-lift); outline-offset: 2px; border-radius: 6px; }

        .bench-tray {
          position: relative;
          margin-top: -14px;
          padding: 14px 12px;
          border-radius: 16px;
          background: var(--stock-2);
          box-shadow: var(--card);
        }
        .bench-tray .eyebrow { font-size: 13px; }
        .bench-row { display: flex; gap: 4px; }
        .bench-man {
          flex: 1 1 0;
          min-width: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 2px;
          padding: 6px 2px;
          border: 0;
          border-radius: 10px;
          background: none;
          cursor: pointer;
        }
        .bench-man [data-drag-handle] { touch-action: none; }
        .bench-man.is-dragging { opacity: .3; }
        .bench-man.is-over { background: var(--uv-block); box-shadow: 0 0 0 2px var(--uv); }
        .bench-name {
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 12px;
          font-weight: 600;
          letter-spacing: -.02em;
        }
        @media (max-width: 359px) {
          .squad-controls { gap: 4px; }
          .squad-controls .gw-step > button { width: 32px; }
          .gw-step-label { font-size: 13.5px; }
          .shape-pick { gap: 5px; font-size: 13px; }
        }
        .bench-list, .formations { display: none; }
        /* Edge to edge on a phone: the pitch is the screen, not a panel on it. */
        @media (max-width: 879px) {
          .squad-pitch:has(.pitch) { margin: 0 calc(var(--gut) * -1); }
          .squad-pitch .pitch { border-radius: 0; padding-bottom: 26px; }
        }
        @media (min-width: 880px) {
          .bench-tray, .shape-pick { display: none; }
          .bench-list { display: block; }
          .formations { display: grid; grid-template-columns: repeat(4, 1fr); }
          .formations button { padding: 0; }
        }
        /* A phone on its side: the pitch down one half, everything else down the
           other, so neither is a strip between two bars. */
        @media (max-height: 480px) and (min-width: 560px) and (max-width: 879px) {
          .squad-grid {
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
            grid-template-rows: auto 1fr;
            grid-template-areas: 'pitch head' 'pitch side';
            column-gap: 20px;
          }
          .squad-pitch:has(.pitch) { margin: 0; padding-top: 12px; }
          .squad-pitch .pitch { border-radius: 16px; }
          .squad-side { margin-top: 8px; }
          .squad-controls { gap: 4px; }
          .squad-controls .gw-step > button { width: 32px; }
          .gw-step-label { font-size: 13.5px; }
          .shape-pick { gap: 5px; font-size: 13px; }
        }
        /* Unreachable rather than absent: the band is eight shapes whether or
           not Saturday has happened. */
        .formations button:disabled { opacity: .35; cursor: not-allowed; }
        .sub-badge {
          margin-left: 7px;
          padding: 2px 7px;
          border-radius: 9px;
          background: var(--uv-block);
          color: var(--uv-lift);
          font-size: 11px;
          font-weight: 650;
          white-space: nowrap;
          vertical-align: 1px;
        }
        /* The grip. Dim until the row is hovered, because five of these down a
           list is a texture and the list is meant to read as names. */
        .drag-ghost {
          position: fixed;
          z-index: 80;
          /* Above the pointer, not on it. Centred, the label covers the slot
             you are aiming at — the one thing you need to see to know whether
             to let go. */
          transform: translate(-50%, calc(-100% - 14px));
          pointer-events: none;
          padding: 7px 11px;
          border-radius: var(--r-sm);
          border: 1px solid var(--uv);
          background: var(--uv);
          color: var(--uv-ink);
          font-size: 12px;
          font-weight: 700;
          letter-spacing: -.01em;
          white-space: nowrap;
        }
        .grip {
          display: inline-flex;
          color: var(--fg-3);
          opacity: .35;
          touch-action: none;
          cursor: grab;
          margin-right: 2px;
          transition: opacity .15s var(--ease);
        }
        .list-row:hover .grip { opacity: .8; }
        .grip:active { cursor: grabbing; }
        li.is-dragging { opacity: .35; }
        /* The gap the row would drop into, drawn on the row it would displace. */
        li.is-over .list-row {
          background: var(--uv-block);
          box-shadow: inset 0 2px 0 var(--uv);
        }
        @media (min-width: 880px) {
          .squad-grid {
            grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
            grid-template-rows: auto 1fr;
            grid-template-areas: 'pitch head' 'pitch side';
            column-gap: 32px;
            padding-top: 24px;
          }
          .squad-head .page-head-compact { padding-top: 4px; }
          .squad-side { margin-top: 8px; }
          .squad-pitch { position: sticky; top: calc(var(--head-h) + 20px); align-self: start; }
        }
        @media (min-width: 1080px) {
          .formations { grid-template-columns: repeat(8, 1fr); }
        }
      `}</style>
    </div>
  )
}

/** 1st, 2nd, 3rd. Leagues stop at six, so the teens never come up. */
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`

function PlayerRow ({
  p, lead, trailing, onTap, crest, note, bind, dragging, over
}: {
  p: SquadPlayer
  crest?: number
  lead?: React.ReactNode
  trailing?: React.ReactNode
  /** "On for Pedro Porro" — the substitution, said on the row it happened to. */
  note?: string
  bind?: (id: number) => Record<string, unknown>
  dragging?: boolean
  over?: boolean
  onTap: () => void
}) {
  const flag = availability(p.status)
  const fixture = gwFixtureLabel(p)
  return (
    // The reorder controls sit *beside* the row's hit target, not inside it.
    // Nested buttons are invalid HTML, and a browser that recovers from them
    // does so by making the inner control unreachable by keyboard.
    <li className={[trailing && 'row-with-aside', dragging && 'is-dragging',
                    over && 'is-over'].filter(Boolean).join(' ') || undefined}>
      {/* A locked row still opens: it can't be moved, but it is the row whose
          points you most want itemised. */}
      <button className={`list-row ${p.locked ? 'is-disabled' : ''}`}
        {...(bind ? bind(p.player_id) : { onClick: onTap })}>
        {lead}
        {/* On touch only a handle starts a drag, so the list can still be
            scrolled by touching a row. A mouse drags from anywhere on it, so
            this is a grip on phones and an affordance on desktop. */}
        {bind && (
          <span className="grip" data-drag-handle aria-hidden="true">
            <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor">
              {[0, 1].map(c => [0, 1, 2].map(r => (
                <circle key={`${c}-${r}`} cx={1.5 + c * 7} cy={3 + r * 5} r="1.35" />
              )))}
            </svg>
          </span>
        )}
        <Kit code={crest} gk={p.position === 'GK'} size={34} />
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="name truncate" style={{ display: 'block' }}>
            {p.web_name}
            {note && <span className="sub-badge">{note}</span>}
          </span>
          <span className="row gap-6 tiny muted row-facts" style={{ marginTop: 2 }}>
            <span className="club">{p.position} · {p.club_short ?? '—'}</span>
            {p.locked
              ? <span className="locked"><IconLock /> {p.minutes > 0 ? `${p.minutes}'` : 'Kicked off'}</span>
              : <span>{kickoffLabel(p.kickoff)}</span>}
            {fixture && <span className="fixture">{fixture}</span>}
            {flag && <span style={{ color: flag.tone }}>· {flag.label}</span>}
          </span>
        </span>
        <span className="num" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
          {p.gw_points}
        </span>
      </button>
      {trailing}
    </li>
  )
}
