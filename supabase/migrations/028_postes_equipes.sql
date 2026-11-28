-- 6.21 — Postes équipés de l'extension « Recherche MMTE et GUCE » : un enregistrement par navigateur (identifiant local)
create table if not exists public.stock_postes (
  device_id text primary key,
  uid text not null,
  name text,
  ext_version text,
  navigateur text,
  systeme text,
  mode jsonb,
  mmte text,
  guce text,
  detail jsonb,
  first_at timestamptz not null default now(),
  at timestamptz not null default now()
);
create index if not exists stock_postes_uid_idx on public.stock_postes(uid);
alter table public.stock_postes enable row level security;
revoke all on public.stock_postes from anon, authenticated;
