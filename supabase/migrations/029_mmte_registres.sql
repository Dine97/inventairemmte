-- 6.22 — Registres MMTE (un par agrément) : correspondance avec nos parcs et totaux lus dans MMTE (lecture seule)
create table if not exists public.mmte_registres (
  company_id text primary key,
  company_number text,
  company_type text,
  company_name text not null,
  company_stmtcode text,
  company_wbfont text,
  parc_id bigint references public.parcs(id),
  lien_auto boolean not null default true,
  totaux jsonb,
  totaux_at timestamptz,
  totaux_by text,
  vu_at timestamptz not null default now()
);
create index if not exists mmte_registres_parc_idx on public.mmte_registres(parc_id);
alter table public.mmte_registres enable row level security;
revoke all on public.mmte_registres from anon, authenticated;
-- historique quotidien des totaux (suivi de l'écart MMTE / parc dans le temps)
create table if not exists public.mmte_registres_hist (
  company_id text not null,
  jour date not null,
  totaux jsonb not null,
  primary key (company_id, jour)
);
alter table public.mmte_registres_hist enable row level security;
revoke all on public.mmte_registres_hist from anon, authenticated;
