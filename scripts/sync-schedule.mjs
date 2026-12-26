/**
 * When should the sync run next? The answer depends on the football, not on a
 * fixed interval: points only move while matches are being played, and for a
 * little while after as bonus is added.
 *
 * Kept apart from sync-fpl.mjs so it can be reasoned about (and run) without
 * a database or a network.
 */

const MIN = 60_000
const HOUR = 60 * MIN

/** How often to pull while a match is in play or has just ended. */
export const LIVE_EVERY = 3 * MIN
/** How often to pull on a matchday before kickoff: lineup news and locks. */
export const IDLE_EVERY = 20 * MIN
/** A match this close is worth staying awake for. */
export const LOOKAHEAD = 12 * HOUR
/** Kickoff to "bonus has landed", generously. */
const MATCH_WINDOW = 3.5 * HOUR
/** A match that started and never reported full time is abandoned by now. */
const STUCK_AFTER = 6 * HOUR
/** Be syncing already when the whistle goes: kickoff is what locks players. */
const LEAD = 5 * MIN

/**
 * @param fixtures FPL `/fixtures/` rows (kickoff_time, finished_provisional)
 * @param now      ms since epoch
 * @returns ms to wait before the next sync, or null when no match is close
 *          enough to be worth waiting for.
 */
export function nextSyncDelay (fixtures, now) {
  let nextKickoff = Infinity
  let live = false

  for (const f of fixtures) {
    if (!f.kickoff_time) continue // postponed, not yet rescheduled
    const k = Date.parse(f.kickoff_time)
    if (Number.isNaN(k)) continue
    const since = now - k
    if (since < -LEAD) { nextKickoff = Math.min(nextKickoff, k); continue }
    if (since < MATCH_WINDOW) live = true
    else if (!f.finished_provisional && since < STUCK_AFTER) live = true
  }

  if (live) return LIVE_EVERY
  const until = nextKickoff - now
  if (until > LOOKAHEAD) return null
  // Wake just before kickoff rather than up to twenty minutes after it.
  return Math.max(MIN, Math.min(IDLE_EVERY, until - LEAD))
}
