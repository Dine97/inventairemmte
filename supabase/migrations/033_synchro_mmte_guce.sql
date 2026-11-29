-- 6.26 : synchronisation automatique MMTE et GUCE par un poste synchroniseur (extension 1.6)
-- Fiches lues par châssis (connu ou non de nos stocks), file d'attente, journal des synchronisations, clé du poste.
create table if not exists public.sync_keys (
  id bigserial primary key,
  key_hash text not null unique,
  poste text not null,
  created_by text, created_at timestamptz not null default now(),
  revoked_at timestamptz, last_seen timestamptz
);
create table if not exists public.sync_chassis (
  chassis text primary key,
  mmte jsonb, mmte_etat text, mmte_at timestamptz,
  guce jsonb, guce_etat text, guce_at timestamptz
);
create table if not exists public.sync_queue (
  id bigserial primary key,
  chassis text not null,
  reason text not null default 'recherche',
  priority int not null default 5,
  want_mmte boolean not null default true,
  want_guce boolean not null default true,
  requested_at timestamptz not null default now(), requested_by text,
  taken_at timestamptz, done_at timestamptz
);
create unique index if not exists sync_queue_open_uidx on public.sync_queue(chassis) where done_at is null;
create index if not exists sync_queue_next_idx on public.sync_queue(priority, requested_at) where done_at is null;
create table if not exists public.sync_runs (
  id bigserial primary key,
  key_id bigint references public.sync_keys(id),
  poste text, kind text not null, version text,
  started_at timestamptz not null default now(), ended_at timestamptz,
  status text not null default 'en_cours', summary jsonb, log jsonb
);
create index if not exists sync_runs_started_idx on public.sync_runs(started_at desc);
alter table public.sync_keys enable row level security;
alter table public.sync_chassis enable row level security;
alter table public.sync_queue enable row level security;
alter table public.sync_runs enable row level security;
revoke all on public.sync_keys, public.sync_chassis, public.sync_queue, public.sync_runs from anon, authenticated;

-- Mise en file d'attente (une seule demande ouverte par châssis : la priorité la plus haute et les besoins s'additionnent)
create or replace function public.sync_enqueue(p_chassis text[], p_reason text, p_prio int, p_by text, p_mmte boolean default true, p_guce boolean default true)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into sync_queue(chassis, reason, priority, want_mmte, want_guce, requested_by)
  select distinct upper(regexp_replace(c, '[\s\-\./_*]', '', 'g')), p_reason, p_prio, p_mmte, p_guce, p_by
  from unnest(p_chassis) c where length(regexp_replace(coalesce(c, ''), '[\s\-\./_*]', '', 'g')) >= 6
  on conflict (chassis) where done_at is null do update set
    priority = least(sync_queue.priority, excluded.priority),
    reason = case when excluded.priority < sync_queue.priority then excluded.reason else sync_queue.reason end,
    want_mmte = sync_queue.want_mmte or excluded.want_mmte, want_guce = sync_queue.want_guce or excluded.want_guce,
    taken_at = case when excluded.priority < sync_queue.priority then null else sync_queue.taken_at end;
  get diagnostics n = row_count;
  return n;
end $$;

-- Prochains châssis à lire. Rattrapage : véhicules présents sans fiche MMTE (ou fiche de plus de 30 jours), MMTE seulement.
create or replace function public.sync_next(p_limit int, p_backfill boolean, p_mmte boolean, p_guce boolean)
returns table(id bigint, chassis text, reason text, priority int, want_mmte boolean, want_guce boolean)
language plpgsql security definer set search_path = public as $$
begin
  if p_backfill and p_mmte and (select count(*) from sync_queue q where q.done_at is null) < p_limit then
    insert into sync_queue(chassis, reason, priority, want_mmte, want_guce, requested_by)
    select v.chassis, 'rattrapage', 9, true, false, 'Synchronisation'
    from vehicles v
    where v.deleted_at is null and v.current_parc_id is not null
      and not exists (select 1 from sync_chassis sc where sc.chassis = v.chassis and sc.mmte_at > now() - interval '30 days')
      and not exists (select 1 from sync_queue q where q.chassis = v.chassis and q.done_at is null)
    order by v.chassis
    limit 300
    on conflict do nothing;
  end if;
  return query
  with c as (
    select q.id from sync_queue q
    where q.done_at is null and (q.taken_at is null or q.taken_at < now() - interval '10 minutes')
      and ((p_mmte and q.want_mmte) or (p_guce and q.want_guce))
    order by q.priority, q.requested_at
    limit greatest(1, least(p_limit, 100))
    for update skip locked)
  update sync_queue q set taken_at = now() from c where q.id = c.id
  returning q.id, q.chassis, q.reason, q.priority, q.want_mmte and p_mmte, q.want_guce and p_guce;
end $$;

revoke all on function public.sync_enqueue(text[], text, int, text, boolean, boolean), public.sync_next(int, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.sync_enqueue(text[], text, int, text, boolean, boolean), public.sync_next(int, boolean, boolean, boolean) to service_role;
