-- Las filas antiguas no tienen medidas de audio ni información de audiencia.
begin;
alter table public.song_plays
  add column if not exists play_kind text check (play_kind in ('request','autoplay','unknown')),
  add column if not exists artist_key text,
  add column if not exists ended_at timestamptz,
  add column if not exists end_reason text,
  add column if not exists emitted_ms bigint check (emitted_ms >= 0),
  add column if not exists audience_ms bigint check (audience_ms >= 0 and audience_ms <= emitted_ms);

create index if not exists song_plays_request_history on public.song_plays(user_id, played_at desc, id desc);
alter table public.song_plays enable row level security;

-- Solo el identificador del proveedor vinculado a la sesión, nunca los metadatos editables.
create schema if not exists ignite_private;
revoke all on schema ignite_private from public, anon;
grant usage on schema ignite_private to authenticated;
create or replace function ignite_private.my_discord_id()
returns text language sql stable security definer set search_path = ''
as $$
  select i.provider_id from auth.identities i
  where i.user_id = (select auth.uid()) and i.provider = 'discord'
  limit 1
$$;
revoke all on function ignite_private.my_discord_id() from public, anon;
grant execute on function ignite_private.my_discord_id() to authenticated;

drop policy if exists "Allow public select on song_plays" on public.song_plays;
drop policy if exists "Allow public insert on song_plays" on public.song_plays;
drop policy if exists own_requested_plays on public.song_plays;
create policy own_requested_plays on public.song_plays for select to authenticated
  using (user_id = (select ignite_private.my_discord_id()) and (play_kind is null or play_kind = 'request'));
grant select on public.song_plays to authenticated;
grant select, insert, update on public.song_plays to service_role;
commit;
