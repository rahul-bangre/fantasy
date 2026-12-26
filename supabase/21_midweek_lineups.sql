-- ============================================================================
--  Let this week's lineup be changed after signing somebody for next week.
--
--  Since 16_signings_next_week.sql a signing or trade made mid-gameweek leaves
--  the week being played alone: the man you dropped stays in that week's
--  lineup and keeps scoring for you, and his replacement arrives next week.
--  set_lineup() never heard about it. It checked all sixteen names against the
--  roster you hold now, the dropped man is not on it, and so every change to
--  the week was refused, including a swap of two others still to kick off.
--
--  The same check was also too generous the other way. The new signing *is* on
--  the roster, and with no row in the week's lineup the kick-off lock had
--  nothing to compare him with, so a hand-made request could put him in the
--  week being played after he had scored.
--
--  Both are one mistake: a gameweek under way belongs to the sixteen in its
--  lineup, not to today's roster. Every other check is unchanged.
--
--  Safe to re-run. Supersedes set_lineup in 20_settled_subs.sql.
-- ============================================================================

create or replace function set_lineup(p_league uuid, p_gw int, p_starters int[], p_bench int[])
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid; pos player_pos; c int; was int; pid int; i int;
  old_status lineup_status; had_lineup boolean;
  was_order int[]; now_order int[]; settled boolean;
begin
  me := assert_member(p_league);

  if array_length(p_starters, 1) <> 11 then raise exception 'You must start exactly 11 players.'; end if;
  if array_length(p_bench, 1) <> 5      then raise exception 'You must bench exactly 5 players.'; end if;

  -- Whose names may appear. A gameweek under way is played by the sixteen it
  -- kicked off with, whoever has been signed, dropped or traded since; any
  -- other gameweek is played by the squad you hold now.
  settled := gw_started(p_gw)
             and exists (select 1 from lineups where member_id = me and gw = p_gw);

  if exists (select 1 from unnest(p_starters || p_bench) x
             where case when settled
               then not exists (select 1 from lineups ln
                                 where ln.member_id = me and ln.gw = p_gw and ln.player_id = x)
               else not exists (select 1 from roster_players r
                                 where r.member_id = me and r.player_id = x) end) then
    if settled then
      raise exception 'Gameweek % has kicked off, so only the players in your squad for that gameweek can play in it.', p_gw;
    end if;
    raise exception 'That player is not in your squad.';
  end if;

  if (select count(distinct x) from unnest(p_starters || p_bench) x) <> 16 then
    raise exception 'Duplicate players in the lineup.';
  end if;

  -- Counted before the delete below, because it is what the gameweek was set
  -- out in and the freeze is measured against it.
  had_lineup := exists (select 1 from lineups
                         where member_id = me and gw = p_gw and status = 'starter');

  foreach pos in array array['GK','DEF','MID','FWD']::player_pos[] loop
    select count(*) into c from unnest(p_starters) x
     join epl_players p on p.id = x where p.position = pos;

    if c < xi_min(pos) then
      raise exception 'An XI needs at least % %, and yours has %.', xi_min(pos), pos, c;
    end if;
    if c > xi_max(pos) then
      raise exception 'An XI can start at most % %, and yours has %.', xi_max(pos), pos, c;
    end if;

    -- A gameweek being played is settled. Like-for-like swaps still go
    -- through, which is every change that keeps these four counts.
    if had_lineup and gw_started(p_gw) then
      select count(*) into was from lineups ln join epl_players p on p.id = ln.player_id
       where ln.member_id = me and ln.gw = p_gw and ln.status = 'starter' and p.position = pos;
      if c <> was then
        raise exception
          'Gameweek % has kicked off, so it keeps the shape it started in. Swap like for like this week, or change your formation in a gameweek that has not begun.',
          p_gw;
      end if;
    end if;
  end loop;

  -- A player whose match in this gameweek has kicked off cannot change status.
  foreach pid in array (p_starters || p_bench) loop
    select status into old_status from lineups
     where member_id = me and gw = p_gw and player_id = pid;
    if old_status is not null and is_player_locked(pid, p_gw) then
      if (old_status = 'starter') <> (pid = any(p_starters)) then
        raise exception 'That player''s match has already started.';
      end if;
    end if;
  end loop;

  -- Nor can he change where he stands in the bench order, which is the rest of
  -- what "he cannot be moved" has to mean now that the order decides who covers
  -- a blank. Only the men who have kicked off are compared: two substitutes
  -- still to play can be reordered all week, because neither of them can come
  -- on and the week turns on none of it.
  if had_lineup and gw_started(p_gw) then
    select coalesce(array_agg(ln.player_id order by ln.bench_priority nulls last, ln.player_id), '{}')
      into was_order
      from lineups ln
     where ln.member_id = me and ln.gw = p_gw and ln.status = 'substitute'
       and is_player_locked(ln.player_id, p_gw);

    select coalesce(array_agg(t.x order by t.ord), '{}')
      into now_order
      from unnest(p_bench) with ordinality as t(x, ord)
     where is_player_locked(t.x, p_gw);

    if was_order <> now_order then
      raise exception
        'Gameweek % has kicked off. A substitute whose own match has started keeps his place in the bench order.',
        p_gw;
    end if;
  end if;

  delete from lineups where member_id = me and gw = p_gw;

  insert into lineups (league_id, member_id, gw, player_id, status, bench_priority)
  select p_league, me, p_gw, x, 'starter', null from unnest(p_starters) x;

  i := 0;
  foreach pid in array p_bench loop
    i := i + 1;
    insert into lineups (league_id, member_id, gw, player_id, status, bench_priority)
    values (p_league, me, p_gw, pid, 'substitute', i);
  end loop;
end $$;

grant execute on function set_lineup(uuid,int,int[],int[]) to authenticated;
