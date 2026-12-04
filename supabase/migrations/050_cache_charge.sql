-- 6.44.2 : moins de charge sur la base — compteurs mis en cache quelques dizaines de secondes
create table if not exists public.stock_cache (key text primary key, val jsonb, at timestamptz not null default now());
alter table public.stock_cache enable row level security;

create or replace function public.stock_sync_compteurs()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'file', (select jsonb_build_object('total', coalesce(sum(n), 0), 'par', coalesce(jsonb_object_agg(reason, n), '{}'::jsonb))
             from (select coalesce(reason, 'autres') reason, count(*) n from sync_queue where done_at is null group by 1) x),
    'couverture', stock_sync_couverture(),
    'copie', (select reltuples::bigint from pg_class where oid = 'public.mmte_chassis'::regclass),
    'registres', (select count(*) from mmte_registre_lignes));
$$;
revoke all on function public.stock_sync_compteurs() from public, anon, authenticated;
grant execute on function public.stock_sync_compteurs() to service_role;
