import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import * as api from '../lib/api'
import { useToast } from '../lib/toast'
import { useLeague } from '../components/LeagueLayout'
import { Eyebrow, Loading, Notice, PageHead, Sparkline } from '../components/ui'
import { relativeTime } from '../lib/format'
import type { LeaguePlayer, Standing, Txn } from '../lib/types'

const TXN_VERB: Record<Txn['type'], string> = {
  draft: 'drafted', add: 'signed', drop: 'released', add_drop: 'signed',
  trade: 'received', commissioner: 'commissioner'
}

export default function Table () {
  const { league, members, me, currentGw, isCommissioner } = useLeague()
  const { fail } = useToast()
  const [rows, setRows] = useState<Standing[] | null>(null)
  const [txns, setTxns] = useState<Txn[]>([])
  const [players, setPlayers] = useState<LeaguePlayer[]>([])
  const [scores, setScores] = useState<{ member_id: string; gw: number; points: number }[]>([])

  useEffect(() => {
    Promise.all([
      api.getStandings(league.id),
      api.getTransactions(league.id, 40),
      api.getLeaguePlayers(league.id).catch(() => [] as LeaguePlayer[]),
      api.getMemberScores(league.id).catch(() => [])
    ]).then(([s, t, p, sc]) => { setRows(s); setTxns(t); setPlayers(p); setScores(sc) }).catch(fail)
  }, [league.id, fail])

  const nameOf = useMemo(() => new Map(members.map(m => [m.id, m.team_name])), [members])
  const playerName = useMemo(() => new Map(players.map(p => [p.id, p.web_name])), [players])

  // Equal totals share a rank; the spec says show them level rather than invent
  // a tiebreak.
  const ranked = useMemo(() => {
    if (!rows) return []
    let lastPoints = Number.NaN
    let lastRank = 0
    return rows.map((r, i) => {
      const rank = r.total_points === lastPoints ? lastRank : i + 1
      lastPoints = r.total_points; lastRank = rank
      return { ...r, rank }
    })
  }, [rows])

  const tied = ranked.some((r, i) => i > 0 && r.rank === ranked[i - 1].rank)

  // Draft picks already have a whole screen of their own, and 96 of them would
  // bury every real move. This feed is for what happens after the draft.
  const activity = useMemo(() => txns.filter(t => t.type !== 'draft'), [txns])

  /** Points per gameweek per manager, in gameweek order, for the sparkline. */
  const trend = useMemo(() => {
    const by = new Map<string, number[]>()
    for (const s of scores) {
      if (s.gw < league.scoring_start_gw) continue
      const list = by.get(s.member_id) ?? []
      list.push(s.points)
      by.set(s.member_id, list)
    }
    return by
  }, [scores, league.scoring_start_gw])

  /** This gameweek on its own, best first. */
  const week = useMemo(() => [...(rows ?? [])].sort((a, b) => b.gw_points - a.gw_points), [rows])
  const weekTop = Math.max(1, ...week.map(r => r.gw_points))

  return (
    <div className="page narrow">
      <PageHead
        title="Table"
        meta={`Official FPL points, counted from gameweek ${league.scoring_start_gw}.`} />

      {rows === null ? <Loading rows={6} /> : (
        <>
          <div>
            <div className="thead">
              <span style={{ width: 18 }}>#</span>
              <span className="grow">Team</span>
              <span className="spark-head" style={{ width: 96 }}>Form</span>
              <span className="stand-total">Total</span>
            </div>
            <ul>
              {ranked.map(r => (
                <li key={r.member_id}>
                  {/* Your own row is the first thing anyone looks for in a
                      table, and "· you" in 12px grey is not findable at a
                      glance. Marking the row means you never have to read
                      the names to locate yourself. */}
                  <Link
                    className={`list-row${r.member_id === me.id ? ' is-you' : ''}`}
                    to={r.member_id === me.id
                      ? `/l/${league.id}/team`
                      : `/l/${league.id}/team/${r.member_id}`}>
                    <span className="num" style={{
                      width: 18, fontSize: 16, fontWeight: 700,
                      color: r.rank === 1 ? 'var(--uv)' : 'var(--fg-3)'
                    }}>{r.rank}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="name truncate" style={{ display: 'block' }}>
                        {r.team_name}{r.member_id === me.id && <span className="tiny muted"> · you</span>}
                      </span>
                      <span className="tiny muted truncate" style={{ display: 'block' }}>
                        {r.manager_name}
                        {r.rank === 1 && league.status === 'completed' && ' · Champion'}
                        {r.bonus_points > 0 && ` · +${r.bonus_points} predicted`}
                      </span>
                    </span>
                    <Sparkline values={(trend.get(r.member_id) ?? []).slice(-8)} />
                    <span className="stand-total num">
                      <b>{r.total_points}</b>
                      <span className="tiny muted">+{r.gw_points}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-32">
            <Eyebrow>Points in gameweek {currentGw}</Eyebrow>
            <div className="card week-bars">
              {week.map(r => (
                <div key={r.member_id} className={`week-bar${r.member_id === me.id ? ' is-you' : ''}`}>
                  <span className="truncate">{r.team_name}</span>
                  <i style={{ width: `${Math.max(0, r.gw_points) / weekTop * 100}%` }} />
                  <b className="num">{r.gw_points}</b>
                </div>
              ))}
            </div>
          </div>

          {tied && (
            <div className="mt-16">
              <Notice>Managers on the same total are shown level — there’s no tiebreaker.</Notice>
            </div>
          )}

        </>
      )}

      <div className="mt-40">
        <Eyebrow>League activity</Eyebrow>
        {activity.length === 0 ? (
          <div className="empty">No moves yet. Signings and trades show up here.</div>
        ) : (
          <ul className="list">
            {activity.map(t => (
              <li key={t.id} className="list-row">
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="small feed-line">
                    <strong style={{ fontWeight: 600 }}>
                      {t.member_id ? nameOf.get(t.member_id) ?? 'A manager' : 'Commissioner'}
                    </strong>
                    {' '}{TXN_VERB[t.type]}{' '}
                    {t.player_in_id ? playerName.get(t.player_in_id) ?? `#${t.player_in_id}` : ''}
                    {t.player_out_id && t.type === 'add_drop'
                      ? <span className="muted">, dropped {playerName.get(t.player_out_id) ?? `#${t.player_out_id}`}</span>
                      : null}
                  </span>
                  {t.note && <span className="tiny muted">{t.note}</span>}
                </span>
                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>
                  {relativeTime(t.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* The header has no room for these below a desktop width. */}
      <div className="league-links">
        <Link to="/rules">Rules</Link>
        {isCommissioner && <Link to={`/l/${league.id}/commissioner`}>Commissioner</Link>}
      </div>
    </div>
  )
}
