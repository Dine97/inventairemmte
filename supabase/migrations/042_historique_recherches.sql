-- 6.31 : historique des recherches — « Récentes » par utilisateur et par écran, journal pour l'administrateur (12 mois)
create table if not exists public.stock_recherches (
  id bigserial primary key,
  uid text not null,
  user_name text,
  ecran text not null,
  q text not null,
  kind text not null default 'texte',
  resume text,
  payload jsonb,
  epingle boolean not null default false,
  masque boolean not null default false,
  at timestamptz not null default now()
);
create index if not exists stock_recherches_user on public.stock_recherches (uid, ecran, at desc);
create index if not exists stock_recherches_at on public.stock_recherches (at desc);
create index if not exists stock_recherches_q on public.stock_recherches (q);
alter table public.stock_recherches enable row level security;
revoke all on public.stock_recherches from public, anon, authenticated;
grant all on public.stock_recherches to service_role;
grant usage, select on sequence public.stock_recherches_id_seq to service_role;

-- Récentes d'un utilisateur sur un écran : épinglées, puis les dernières (une ligne par recherche distincte), 50 au plus
create or replace function public.stock_recherches_recentes(p_uid text, p_ecran text, p_n int default 10)
returns jsonb language sql stable security definer set search_path = public as $$
  with d as (
    select distinct on (q) id, q, kind, resume, payload, epingle, at
    from stock_recherches where uid = p_uid and ecran = p_ecran and not masque
    order by q, epingle desc, at desc)
  select jsonb_build_object(
    'epinglees', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (select * from d where epingle) x), '[]'),
    'recentes', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (select * from d where not epingle order by at desc limit least(greatest(p_n, 1), 50)) x), '[]'));
$$;

-- purge : 12 mois (les épinglées restent)
create or replace function public.stock_recherches_purge()
returns int language sql security definer set search_path = public as $$
  with del as (delete from stock_recherches where at < now() - interval '12 months' and not epingle returning 1) select count(*)::int from del;
$$;
revoke all on function public.stock_recherches_recentes(text, text, int), public.stock_recherches_purge() from public, anon, authenticated;
grant execute on function public.stock_recherches_recentes(text, text, int), public.stock_recherches_purge() to service_role;
