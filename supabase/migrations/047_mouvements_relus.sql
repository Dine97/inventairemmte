-- 6.39 : tout nouveau mouvement (MMTE ou GUCE) fait relire la fiche du véhicule, sans attendre 30 jours.
-- Indices : véhicule entré ou sorti de l'onglet Entrées d'un registre, ligne changée dans la page Châssis,
-- demande / enlèvement au CVQ, mouvement déclaré par un parc (ces deux derniers par le serveur). Relecture de fond : 7 jours.

create or replace function public.stock_mmte_registre_copie(p_company text, p_token timestamptz, p_rows jsonb, p_fin boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; d int := 0; deja boolean; nouv text[]; partis text[];
begin
  select exists (select 1 from mmte_registre_lignes where company_id = p_company and vu_at < p_token) into deja;
  with ins as (
    insert into mmte_registre_lignes(company_id, chassis, bl, enreg, depot, jours, prorogation, besc, statut, vu_at)
    select distinct on (c) p_company, c, nullif(r->>'bl', ''), stock_fr_date(r->>'enreg'), stock_fr_date(r->>'depot'), nullif(regexp_replace(coalesce(r->>'jours', ''), '[^0-9-]', '', 'g'), '')::int,
      nullif(r->>'prorogation', ''), nullif(r->>'besc', ''), nullif(r->>'statut', ''), p_token
    from (select upper(regexp_replace(coalesce(r->>'chassis', ''), '^NON-D[ÉE]BARQU[ÉE]-|[\s\-\./_*]', '', 'gi')) c, r from jsonb_array_elements(coalesce(p_rows, '[]')) r) z
    where length(c) >= 6 order by c
    on conflict (company_id, chassis) do update set bl = excluded.bl, enreg = excluded.enreg, depot = excluded.depot, jours = excluded.jours, prorogation = excluded.prorogation,
      besc = excluded.besc, statut = excluded.statut, vu_at = excluded.vu_at
    returning chassis, (xmax = 0) as nouveau)
  select count(*), array_agg(chassis) filter (where nouveau) into n, nouv from ins;
  -- entrées nouvelles dans le registre (pas à la première copie)
  if deja and coalesce(array_length(nouv, 1), 0) > 0 then perform sync_enqueue(nouv, 'mouvement', 3, 'Registre MMTE', true, true); end if;
  if p_fin then
    with del as (delete from mmte_registre_lignes where company_id = p_company and vu_at < p_token returning chassis)
    select count(*), array_agg(chassis) into d, partis from del;
    -- sortis de l'onglet Entrées : sortie ou transfert probable
    if coalesce(array_length(partis, 1), 0) > 0 then perform sync_enqueue(partis, 'mouvement', 3, 'Registre MMTE', true, true); end if;
    update mmte_registres set totaux = coalesce(totaux, '{}'::jsonb) || jsonb_build_object('entrees', (select count(*) from mmte_registre_lignes where company_id = p_company)),
      totaux_at = now() where company_id = p_company;
  end if;
  return jsonb_build_object('lignes', n, 'retirees', d);
end $$;

-- page Châssis : une ligne qui change (CVQ, BESC, dates, manifeste, BL) pour un véhicule de nos stocks → fiche relue
create or replace function public.stock_mmte_chassis_changes(p_rows jsonb)
returns int language sql security definer set search_path = public as $$
  select coalesce(sync_enqueue(array(
    select t.c from (
      select upper(regexp_replace(coalesce(r->>'chassis', ''), '^NON-D[ÉE]BARQU[ÉE]-|[\s\-\./_*]', '', 'gi')) c,
        nullif(r->>'manifeste', '') manifeste, nullif(r->>'bl', '') bl, stock_fr_date(r->>'enreg') enreg, stock_fr_date(r->>'depot') depot,
        case r->>'cvq' when 'Oui' then true when 'Non' then false end cvq, nullif(r->>'besc', '') besc
      from jsonb_array_elements(coalesce(p_rows, '[]')) r) t
    join mmte_chassis m on m.chassis = t.c
    join vehicles v on v.chassis = t.c and v.deleted_at is null
    where (t.cvq is not null and t.cvq is distinct from m.cvq) or (t.besc is not null and t.besc is distinct from m.besc)
       or (t.depot is not null and t.depot is distinct from m.depot) or (t.enreg is not null and t.enreg is distinct from m.enreg)
       or (t.manifeste is not null and t.manifeste is distinct from m.manifeste) or (t.bl is not null and t.bl is distinct from m.bl)
  ), 'mouvement', 3, 'Page Châssis MMTE', true, true), 0);
$$;
revoke all on function public.stock_mmte_chassis_changes(jsonb) from public, anon, authenticated;
grant execute on function public.stock_mmte_chassis_changes(jsonb) to service_role;

-- relecture de fond : fiches MMTE ou GUCE de plus de 7 jours (au lieu de 30), MMTE et GUCE
create or replace function public.sync_next(p_limit integer, p_backfill boolean, p_mmte boolean, p_guce boolean)
returns table(id bigint, chassis text, reason text, priority integer, want_mmte boolean, want_guce boolean)
language plpgsql security definer set search_path = public as $$
begin
  if p_backfill and (p_mmte or p_guce) and (select count(*) from sync_queue q where q.done_at is null) < p_limit then
    insert into sync_queue(chassis, reason, priority, want_mmte, want_guce, requested_by)
    select v.chassis, 'rattrapage', 9, true, true, 'Synchronisation'
    from vehicles v
    left join sync_chassis sc on sc.chassis = v.chassis
    where v.deleted_at is null and v.current_parc_id is not null
      and (sc.chassis is null or sc.mmte_at is null or sc.mmte_at < now() - interval '7 days' or sc.guce_at is null or sc.guce_at < now() - interval '7 days')
      and not exists (select 1 from sync_queue q where q.chassis = v.chassis and q.done_at is null)
    order by least(coalesce(sc.mmte_at, '-infinity'), coalesce(sc.guce_at, '-infinity')), v.chassis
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

-- la copie de la page Châssis signale d'abord les lignes changées, puis enregistre
do $$
declare src text;
begin
  src := pg_get_functiondef('public.stock_mmte_chassis_upsert'::regproc);
  if position('stock_mmte_chassis_changes' in src) = 0 then
    src := replace(src, '  insert into mmte_chassis(chassis, manifeste', '  perform stock_mmte_chassis_changes(p_rows);
  insert into mmte_chassis(chassis, manifeste');
    execute src;
  end if;
end $$;

-- signaux déjà vus : un même indice (ex. demande au CVQ relue à chaque passage) ne relance la fiche qu'une fois
create table if not exists public.mouvements_vus (chassis text not null, signal text not null, vu_at timestamptz not null default now(), primary key (chassis, signal));
alter table public.mouvements_vus enable row level security;

create or replace function public.stock_mouvements_enqueue(p_chassis text[], p_by text, p_signal text default 'cvq')
returns int language plpgsql security definer set search_path = public as $$
declare nv text[];
begin
  with c as (select distinct upper(regexp_replace(x, '[\s\-\./_*]', '', 'g')) ch from unnest(p_chassis) x),
  ins as (insert into mouvements_vus(chassis, signal)
    select c.ch, p_signal from c join vehicles v on v.chassis = c.ch and v.deleted_at is null
    where length(c.ch) >= 6 on conflict do nothing returning chassis)
  select array_agg(chassis) into nv from ins;
  if coalesce(array_length(nv, 1), 0) = 0 then return 0; end if;
  return sync_enqueue(nv, 'mouvement', 3, p_by, true, true);
end $$;

create or replace function public.stock_mouvements_import(p_import bigint)
returns int language sql security definer set search_path = public as $$
  select coalesce(sync_enqueue(array(
    select distinct v.chassis from stays s join vehicles v on v.id = s.vehicle_id
    where s.deleted_at is null and (s.exit_import_id = p_import or (s.entry_import_id = p_import and s.from_parc_id is not null))
  ), 'mouvement', 3, 'Mouvement déclaré par le parc', true, true), 0);
$$;
revoke all on function public.stock_mouvements_enqueue(text[], text, text) from public, anon, authenticated;
revoke all on function public.stock_mouvements_import(bigint) from public, anon, authenticated;
grant execute on function public.stock_mouvements_enqueue(text[], text, text) to service_role;
grant execute on function public.stock_mouvements_import(bigint) to service_role;
