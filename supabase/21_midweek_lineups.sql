-- ============================================================================
--  Bring this folder back in line with the live database.
--
--  Four functions on the live database were newer than the files here. This
--  is their code exactly as it runs there on 2026-12-26, so that setting up a
--  database from these files, or re-running them, does not undo it:
--
--    * current_gw, next_gw: a gameweek turns over when its deadline passes,
--      without waiting for the next sync to move FPL's flags.
--    * add_drop: every signing lands on the next gameweek whose deadline has
--      not passed. The like-for-like exception for the week being played is
--      gone.
--    * set_lineup: a gameweek under way is checked against its own sixteen
--      rather than today's roster, so a signing for next week no longer blocks
--      changes to this one. It may also change formation, as long as nobody
--      who has kicked off moves.
--
--  Safe to re-run. Supersedes current_gw and next_gw (03_functions.sql),
--  add_drop (17_finished_gw_signings.sql) and set_lineup (20_settled_subs.sql).
-- ============================================================================

create or replace function current_gw()
returns int language sql stable security definer set search_path = public as $$
  select coalesce(
    (select max(id) from gameweeks where deadline <= now()),
    (select id from gameweeks where is_current order by id limit 1),
    (select min(id) from gameweeks where deadline > now()),
    (select id from gameweeks where is_next order by id limit 1),
    (select min(id) from gameweeks),
    1);
$$;

create or replace function next_gw()
returns int language sql stable security definer set search_path = public as $$
  select coalesce(
    (select min(id) from gameweeks where deadline > now()),
    (select id from gameweeks where is_next order by id limit 1),
    (select id from gameweeks where not finished order by id limit 1),
    current_gw());
$$;

create or replace function add_drop(p_league uuid, p_add int, p_drop int)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid; add_pos player_pos; drop_pos player_pos; v_gw int;
begin
  me := assert_member(p_league);

  if (select status from leagues where id = p_league) <> 'active' then
    raise exception 'Transactions open once the draft is complete.';
  end if;

  select position into add_pos  from epl_players where id = p_add  and active;
  select position into drop_pos from epl_players where id = p_drop and active;
  if add_pos is null then raise exception 'Unknown player.'; end if;

  if not exists (select 1 from roster_players
                  where member_id = me and player_id = p_drop) then
    raise exception 'You do not own the player you are dropping.';
  end if;

  if exists (select 1 from roster_players where league_id = p_league and player_id = p_add) then
    raise exception 'That player is already owned in this league.';
  end if;

  if squad_flex_after(me, array[add_pos], array[drop_pos]) > 1 then
    raise exception
      'That would leave you short at %. You can only carry one player above the 2/5/5/3 minimum, and yours is already spoken for.',
      drop_pos;
  end if;

  -- The first gameweek whose deadline has not passed. Every gameweek before it
  -- keeps the lineup it was set out in.
  v_gw := next_gw();

  delete from roster_players where member_id = me and player_id = p_drop;

  begin
    insert into roster_players (league_id, member_id, player_id, acquired_via)
    values (p_league, me, p_add, 'free_agent');
  exception when unique_violation then
    raise exception 'Someone signed that player a moment before you did.';
  end;

  insert into transactions (league_id, member_id, type, player_in_id, player_out_id)
  values (p_league, me, 'add_drop', p_add, p_drop);

  -- Any row the arrival still has from gameweek v_gw on is from an earlier spell
  -- in this squad; ensure_lineup() below sets those weeks out again.
  delete from lineups where member_id = me and gw >= v_gw and player_id = p_add;

  if add_pos = drop_pos then
    -- He takes the dropped man's place, starter or bench, from v_gw on.
    update lineups set player_id = p_add
     where member_id = me and gw >= v_gw and player_id = p_drop;
  else
    delete from lineups where member_id = me and gw >= v_gw and player_id = p_drop;
  end if;

  perform ensure_lineup(me, v_gw);
end $$;

create or replace function set_lineup(p_league uuid, p_gw int, p_starters int[], p_bench int[])
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid; pos player_pos; c int; pid int; i int;
  old_status lineup_status; had_lineup boolean;
  was_order int[]; now_order int[];
begin
  me := assert_member(p_league);

  if array_length(p_starters, 1) <> 11 then raise exception 'You must start exactly 11 players.'; end if;
  if array_length(p_bench, 1) <> 5      then raise exception 'You must bench exactly 5 players.'; end if;

  -- Who may appear: the same list member_squad() puts on the screen. A
  -- gameweek under way is the sixteen it kicked off with, whoever has left the
  -- squad since; any other gameweek is the squad you hold.
  if gw_started(p_gw)
     and exists (select 1 from lineups where member_id = me and gw = p_gw) then
    if exists (select 1 from unnest(p_starters || p_bench) x
               where not exists (select 1 from lineups ln
                                  where ln.member_id = me and ln.gw = p_gw
                                    and ln.player_id = x)) then
      raise exception 'Gameweek % has kicked off, so it is played by the squad it kicked off with. A player signed since joins from the next gameweek.', p_gw;
    end if;
  elsif exists (select 1 from unnest(p_starters || p_bench) x
                where not exists (select 1 from roster_players r
                                   where r.member_id = me and r.player_id = x)) then
    raise exception 'That player is not in your squad.';
  end if;

  if (select count(distinct x) from unnest(p_starters || p_bench) x) <> 16 then
    raise exception 'Duplicate players in the lineup.';
  end if;

  -- Counted before the delete below: the bench-order lock compares against it.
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
