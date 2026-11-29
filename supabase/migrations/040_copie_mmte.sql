-- 6.30 : copie de MMTE par le poste synchroniseur — page Châssis (tous les véhicules) et registres des parcs (onglet Entrées)
create table if not exists public.mmte_chassis (
  chassis text primary key,
  manifeste text, bl text, enreg date, depot date, cvq boolean, besc text,
  vu_at timestamptz not null default now()
);
create index if not exists mmte_chassis_manifeste_idx on public.mmte_chassis(manifeste);
create table if not exists public.mmte_registre_lignes (
  company_id text not null,
  chassis text not null,
  bl text, enreg date, depot date, jours int, prorogation text, besc text, statut text,
  vu_at timestamptz not null default now(),
  primary key (company_id, chassis)
);
create index if not exists mmte_registre_lignes_chassis_idx on public.mmte_registre_lignes(chassis);
create table if not exists public.sync_progress (key text primary key, value jsonb, at timestamptz not null default now());
alter table public.mmte_chassis enable row level security;
alter table public.mmte_registre_lignes enable row level security;
alter table public.sync_progress enable row level security;
revoke all on public.mmte_chassis, public.mmte_registre_lignes, public.sync_progress from anon, authenticated;

-- dates de MMTE : « 01 décembre 2025 », « 01/12/2025 » ou ISO
create or replace function public.stock_fr_date(t text)
returns date language plpgsql immutable as $$
declare m text[]; mois int;
begin
  t := lower(trim(coalesce(t, '')));
  if t ~ '^\d{4}-\d{2}-\d{2}' then return left(t, 10)::date; end if;
  m := regexp_match(t, '^(\d{1,2})/(\d{1,2})/(\d{4})');
  if m is not null then return make_date(m[3]::int, m[2]::int, m[1]::int); end if;
  m := regexp_match(t, '^(\d{1,2})\s+([a-zéûè]+)\s+(\d{4})');
  if m is null then return null; end if;
  mois := case m[2] when 'janvier' then 1 when 'février' then 2 when 'fevrier' then 2 when 'mars' then 3 when 'avril' then 4 when 'mai' then 5 when 'juin' then 6
    when 'juillet' then 7 when 'août' then 8 when 'aout' then 8 when 'septembre' then 9 when 'octobre' then 10 when 'novembre' then 11 when 'décembre' then 12 when 'decembre' then 12 end;
  if mois is null then return null; end if;
  return make_date(m[3]::int, mois, m[1]::int);
exception when others then return null;
end $$;

-- lignes de la page Châssis : copie mise à jour, et véhicules de nos stocks complétés (champs vides seulement, marqués « MMTE »)
create or replace function public.stock_mmte_chassis_upsert(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_new int; n_tot int; n_comp int;
begin
  drop table if exists t_mc;
  create temp table t_mc on commit drop as
    select distinct on (c) c as chassis, nullif(r->>'manifeste', '') as manifeste, nullif(r->>'bl', '') as bl, stock_fr_date(r->>'enreg') as enreg, stock_fr_date(r->>'depot') as depot,
      case r->>'cvq' when 'Oui' then true when 'Non' then false end as cvq, nullif(r->>'besc', '') as besc
    from (select upper(regexp_replace(coalesce(r->>'chassis', ''), '^NON-D[ÉE]BARQU[ÉE]-|[\s\-\./_*]', '', 'gi')) as c, r from jsonb_array_elements(coalesce(p_rows, '[]')) r) z
    where length(c) >= 6 order by c;
  select count(*) into n_tot from t_mc;
  select count(*) into n_new from t_mc t where not exists (select 1 from mmte_chassis m where m.chassis = t.chassis);
  insert into mmte_chassis(chassis, manifeste, bl, enreg, depot, cvq, besc, vu_at)
  select chassis, manifeste, bl, enreg, depot, cvq, besc, now() from t_mc
  on conflict (chassis) do update set manifeste = coalesce(excluded.manifeste, mmte_chassis.manifeste), bl = coalesce(excluded.bl, mmte_chassis.bl),
    enreg = coalesce(excluded.enreg, mmte_chassis.enreg), depot = coalesce(excluded.depot, mmte_chassis.depot), cvq = coalesce(excluded.cvq, mmte_chassis.cvq),
    besc = coalesce(excluded.besc, mmte_chassis.besc), vu_at = now();
  with u as (
    update vehicles v set
      manifeste = coalesce(v.manifeste, case when not ('manifeste' = any(coalesce(v.locked_fields, '{}'))) then t.manifeste end),
      bl = coalesce(v.bl, case when not ('bl' = any(coalesce(v.locked_fields, '{}'))) then t.bl end),
      date_arrivee = coalesce(v.date_arrivee, case when not ('date_arrivee' = any(coalesce(v.locked_fields, '{}'))) then t.enreg end),
      mmte_depot_date = coalesce(v.mmte_depot_date, t.depot),
      data = coalesce(v.data, '{}'::jsonb)
        || jsonb_build_object('mmte_copie', jsonb_strip_nulls(jsonb_build_object('manifeste', t.manifeste, 'bl', t.bl, 'enreg', t.enreg, 'depot', t.depot, 'cvq', t.cvq, 'besc', t.besc, 'at', now())))
        || jsonb_build_object('mmte_signe', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
             select jsonb_array_elements_text(coalesce(v.data->'mmte_signe', '[]'::jsonb)) x
             union select 'manifeste' where v.manifeste is null and t.manifeste is not null
             union select 'bl' where v.bl is null and t.bl is not null
             union select 'date_arrivee' where v.date_arrivee is null and t.enreg is not null) y)),
      updated_at = now()
    from t_mc t
    where v.chassis = t.chassis and v.deleted_at is null
      and ((v.manifeste is null and t.manifeste is not null) or (v.bl is null and t.bl is not null) or (v.date_arrivee is null and t.enreg is not null)
           or (v.mmte_depot_date is null and t.depot is not null) or v.data->'mmte_copie' is null
           or v.data->'mmte_copie'->>'cvq' is distinct from t.cvq::text)
    returning v.id)
  select count(*) into n_comp from u;
  return jsonb_build_object('lignes', n_tot, 'nouveaux', n_new, 'vehicules', n_comp);
end $$;

-- registre d'un parc : lignes copiées par lot ; à la fin, les lignes absentes de la dernière lecture sont retirées (véhicules sortis)
create or replace function public.stock_mmte_registre_copie(p_company text, p_token timestamptz, p_rows jsonb, p_fin boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; d int := 0;
begin
  insert into mmte_registre_lignes(company_id, chassis, bl, enreg, depot, jours, prorogation, besc, statut, vu_at)
  select distinct on (c) p_company, c, nullif(r->>'bl', ''), stock_fr_date(r->>'enreg'), stock_fr_date(r->>'depot'), nullif(regexp_replace(coalesce(r->>'jours', ''), '[^0-9-]', '', 'g'), '')::int,
    nullif(r->>'prorogation', ''), nullif(r->>'besc', ''), nullif(r->>'statut', ''), p_token
  from (select upper(regexp_replace(coalesce(r->>'chassis', ''), '^NON-D[ÉE]BARQU[ÉE]-|[\s\-\./_*]', '', 'gi')) c, r from jsonb_array_elements(coalesce(p_rows, '[]')) r) z
  where length(c) >= 6 order by c
  on conflict (company_id, chassis) do update set bl = excluded.bl, enreg = excluded.enreg, depot = excluded.depot, jours = excluded.jours, prorogation = excluded.prorogation,
    besc = excluded.besc, statut = excluded.statut, vu_at = excluded.vu_at;
  get diagnostics n = row_count;
  if p_fin then
    delete from mmte_registre_lignes where company_id = p_company and vu_at < p_token;
    get diagnostics d = row_count;
    update mmte_registres set totaux = coalesce(totaux, '{}'::jsonb) || jsonb_build_object('entrees', (select count(*) from mmte_registre_lignes where company_id = p_company)),
      totaux_at = now() where company_id = p_company;
  end if;
  return jsonb_build_object('lignes', n, 'retirees', d);
end $$;

revoke all on function public.stock_fr_date(text), public.stock_mmte_chassis_upsert(jsonb), public.stock_mmte_registre_copie(text, timestamptz, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.stock_fr_date(text), public.stock_mmte_chassis_upsert(jsonb), public.stock_mmte_registre_copie(text, timestamptz, jsonb, boolean) to service_role;
