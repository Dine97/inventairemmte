-- 6.25 : PTU alimentés par le CVQ de MMTE (vus à quai, demandes soumises, enlèvements directs)
-- Les entrées et les sorties passent par les mouvements saisis habituels (stock_add_moves) : annulables et rejoués par la reconstruction.
alter table public.ptu_manifestes add column if not exists source text not null default 'fichier';
alter table public.ptu_manifestes add column if not exists mmte_id int;
alter table public.ptu_manifestes add column if not exists mmte_totaux jsonb;
alter table public.ptu_manifestes add column if not exists cvq_at timestamptz;
alter table public.stock_moves add column if not exists ptu_manifeste_id bigint references public.ptu_manifestes(id);
create index if not exists stock_moves_ptu_manifeste_idx on public.stock_moves(ptu_manifeste_id) where ptu_manifeste_id is not null;
create unique index if not exists ptu_manifestes_cvq_uidx on public.ptu_manifestes(ptu_id, numero) where cancelled_at is null and source = 'cvq';

-- Marque / modèle / année / destination à partir de la description CVQ (« 2004 OPEL ZAFIRA TRANSIT NIGER »)
create or replace function public.stock_cvq_desc(p text)
returns jsonb language sql immutable as $$
  with d as (select upper(trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))) as s),
  x as (select s, substring(s from '((?:IN )?TRANSIT(?: [A-Z]+)?|COTONOU BENIN|COTONOU BÉNIN)$') as dest from d),
  y as (select dest, trim(regexp_replace(case when dest is null then s else left(s, length(s) - length(dest)) end, '^NEW ', '')) as r from x)
  select jsonb_build_object(
    'annee', substring(r from '^(\d{4}) '),
    'marque', split_part(regexp_replace(r, '^\d{4} ', ''), ' ', 1),
    'modele', nullif(trim(substr(regexp_replace(r, '^\d{4} ', ''), length(split_part(regexp_replace(r, '^\d{4} ', ''), ' ', 1)) + 1)), ''),
    'destination', dest)
  from y;
$$;

-- Un manifeste du CVQ : entrées des véhicules vus à quai, sorties des véhicules avec demande soumise ou enlèvement direct
-- p = { ptu_id, numero, navire, date, mmte_id, totaux, cvq:[{chassis,besc,description,date,poids}], demandes:[chassis], enleves:[chassis],
--       initial (bool : dates de sortie = dernière date CVQ du manifeste), by_uid, by_name }
create or replace function public.stock_ptu_cvq(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ptu parcs%rowtype; v_m bigint; v_res jsonb; v_new int := 0; v_dem int := 0; v_enl int := 0; v_date date; v_out date; v_items jsonb;
  norm text := '[\s\-\./_*]';
begin
  select * into v_ptu from parcs where id = (p->>'ptu_id')::bigint and type = 'ptu' and deleted_at is null;
  if v_ptu.id is null then raise exception 'PTU_INCONNU'; end if;
  if coalesce(p->>'numero', '') = '' then raise exception 'MANIFESTE_MANQUANT'; end if;
  v_date := coalesce(nullif(p->>'date', '')::date, current_date);

  select id into v_m from ptu_manifestes where ptu_id = v_ptu.id and numero = p->>'numero' and cancelled_at is null order by (source = 'cvq') desc, id limit 1;
  if v_m is null then
    insert into ptu_manifestes(ptu_id, numero, navire, date_arrivee, file_name, nb, source, mmte_id, created_by)
    values (v_ptu.id, p->>'numero', nullif(p->>'navire', ''), v_date, 'CVQ MMTE', 0, 'cvq', nullif(p->>'mmte_id', '')::int, p->>'by_name')
    returning id into v_m;
  end if;

  drop table if exists t_cvq;
  create temp table t_cvq on commit drop as
    select distinct on (c) c as chassis, it, coalesce(nullif(it->>'date', '')::date, v_date) as d
    from (select coalesce(a.chassis, upper(regexp_replace(it->>'chassis', norm, '', 'g'))) as c, it
          from jsonb_array_elements(coalesce(p->'cvq', '[]')) it
          left join chassis_aliases a on a.alias = upper(regexp_replace(it->>'chassis', norm, '', 'g'))
          where coalesce(it->>'chassis', '') <> '' and upper(it->>'chassis') not like 'NON-D%') z
    where length(c) >= 5
    order by c;

  -- véhicules vus à quai pas encore entrés au PTU pour ce manifeste
  select coalesce(jsonb_agg(jsonb_build_object('chassis', t.chassis, 'date', t.d,
           'marque', initcap(nullif(stock_cvq_desc(t.it->>'description')->>'marque', '')), 'modele', stock_cvq_desc(t.it->>'description')->>'modele',
           'annee', stock_cvq_desc(t.it->>'description')->>'annee', 'navire', nullif(p->>'navire', ''), 'manifeste', p->>'numero', 'date_arrivee', v_date)), '[]')
  into v_items
  from t_cvq t
  where not exists (select 1 from stock_moves mv join vehicles v on v.id = mv.vehicle_id
                    where v.chassis = t.chassis and mv.parc_id = v_ptu.id and mv.kind = 'entree' and mv.cancelled_at is null
                      and (mv.ptu_manifeste_id = v_m or mv.batch_id = (select batch_id from ptu_manifestes where id = v_m)));
  if jsonb_array_length(v_items) > 0 then
    v_res := stock_add_moves(jsonb_build_object('parc_name', v_ptu.name, 'kind', 'entree', 'motif', 'Manifeste ' || (p->>'numero') || ' (CVQ MMTE)',
               'source', 'cvq', 'file_name', 'CVQ MMTE', 'items', v_items, 'by_uid', p->>'by_uid', 'by_name', coalesce(p->>'by_name', 'CVQ MMTE')));
    update stock_moves set ptu_manifeste_id = v_m where batch_id = (v_res->>'batch_id')::bigint;
    update ptu_manifestes set batch_id = coalesce(batch_id, (v_res->>'batch_id')::bigint) where id = v_m;
    v_new := jsonb_array_length(v_items);
  end if;

  -- informations CVQ gardées sur la fiche (BESC, description, destination, date de vu à quai, poids)
  update vehicles v set data = coalesce(v.data, '{}'::jsonb) || jsonb_build_object('cvq', jsonb_strip_nulls(jsonb_build_object(
      'ptu', v_ptu.name, 'manifeste', p->>'numero', 'navire', nullif(p->>'navire', ''), 'besc', nullif(t.it->>'besc', ''), 'description', nullif(t.it->>'description', ''),
      'destination', stock_cvq_desc(t.it->>'description')->>'destination', 'poids', nullif(t.it->>'poids', ''), 'date', t.d, 'at', now()))), updated_at = now()
  from t_cvq t where v.chassis = t.chassis and v.deleted_at is null
    and (v.data->'cvq'->>'manifeste' is distinct from p->>'numero' or v.data->'cvq'->>'besc' is distinct from nullif(t.it->>'besc', ''));

  v_out := case when coalesce((p->>'initial')::boolean, false) then coalesce((select max(d) from t_cvq), v_date) else current_date end;

  -- sorties : demande soumise dans MMTE (départ vers un parc) puis enlèvement direct
  select coalesce(jsonb_agg(jsonb_build_object('chassis', v.chassis, 'date', greatest(v_out, s.entry_date))), '[]') into v_items
  from (select distinct coalesce(a.chassis, upper(regexp_replace(x, norm, '', 'g'))) as c
        from jsonb_array_elements_text(coalesce(p->'demandes', '[]')) x left join chassis_aliases a on a.alias = upper(regexp_replace(x, norm, '', 'g'))
        where upper(x) not like 'NON-D%') dm
  join vehicles v on v.chassis = dm.c
  join stays s on s.vehicle_id = v.id and s.parc_id = v_ptu.id and s.exit_date is null and s.deleted_at is null;
  if jsonb_array_length(v_items) > 0 then
    v_res := stock_add_moves(jsonb_build_object('parc_name', v_ptu.name, 'kind', 'sortie', 'motif', 'Demande soumise dans MMTE (manifeste ' || (p->>'numero') || ')',
               'justif_type', 'Demande soumise dans MMTE', 'source', 'cvq', 'file_name', 'CVQ MMTE', 'items', v_items, 'by_uid', p->>'by_uid', 'by_name', coalesce(p->>'by_name', 'CVQ MMTE')));
    update stock_moves set ptu_manifeste_id = v_m where batch_id = (v_res->>'batch_id')::bigint;
    v_dem := jsonb_array_length(v_items);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('chassis', v.chassis, 'date', greatest(v_out, s.entry_date))), '[]') into v_items
  from (select distinct upper(regexp_replace(x, norm, '', 'g')) as c from jsonb_array_elements_text(coalesce(p->'enleves', '[]')) x) dm
  join vehicles v on v.chassis = dm.c
  join stays s on s.vehicle_id = v.id and s.parc_id = v_ptu.id and s.exit_date is null and s.deleted_at is null;
  if jsonb_array_length(v_items) > 0 then
    v_res := stock_add_moves(jsonb_build_object('parc_name', v_ptu.name, 'kind', 'sortie', 'motif', 'Enlèvement direct (MMTE, manifeste ' || (p->>'numero') || ')',
               'justif_type', 'Enlèvement direct (MMTE)', 'source', 'cvq', 'file_name', 'CVQ MMTE', 'items', v_items, 'by_uid', p->>'by_uid', 'by_name', coalesce(p->>'by_name', 'CVQ MMTE')));
    update stock_moves set ptu_manifeste_id = v_m where batch_id = (v_res->>'batch_id')::bigint;
    v_enl := jsonb_array_length(v_items);
  end if;

  update ptu_manifestes set nb = (select count(distinct mv.vehicle_id) from stock_moves mv where mv.kind = 'entree' and mv.cancelled_at is null and (mv.ptu_manifeste_id = v_m or mv.batch_id = ptu_manifestes.batch_id)),
    navire = coalesce(navire, nullif(p->>'navire', '')), mmte_id = coalesce(nullif(p->>'mmte_id', '')::int, mmte_id),
    mmte_totaux = coalesce(p->'totaux', mmte_totaux), cvq_at = now()
  where id = v_m;
  return jsonb_build_object('manifeste_id', v_m, 'entrees', v_new, 'demandes', v_dem, 'enleves', v_enl);
end $$;

-- Synthèse par manifeste : véhicules entrés par fichier ou par le CVQ ; « Partis en parc » compte aussi les demandes soumises dans MMTE
create or replace function public.stock_ptu_manifestes(p_ptu bigint)
returns table(id bigint, ptu_id bigint, ptu text, numero text, navire text, date_arrivee date, file_name text, created_by text, created_at timestamptz,
  manifestes int, en_parc int, enleves int, au_ptu int, au_ptu_depuis_max int)
language sql stable security definer set search_path = public as $$
  select m.id, m.ptu_id, p.name, m.numero, m.navire, m.date_arrivee, m.file_name, m.created_by, m.created_at,
    count(distinct mv.vehicle_id)::int,
    count(distinct mv.vehicle_id) filter (where s.exit_kind = 'transfert' or s.justif_type = 'Demande soumise dans MMTE')::int,
    count(distinct mv.vehicle_id) filter (where s.exit_kind in ('sortie', 'manuel') and s.justif_type is distinct from 'Demande soumise dans MMTE')::int,
    count(distinct mv.vehicle_id) filter (where s.id is not null and s.exit_date is null)::int,
    max(current_date - s.entry_date) filter (where s.id is not null and s.exit_date is null)::int
  from ptu_manifestes m
  join parcs p on p.id = m.ptu_id
  left join stock_moves mv on mv.kind = 'entree' and mv.cancelled_at is null and (mv.batch_id = m.batch_id or mv.ptu_manifeste_id = m.id)
  left join lateral (select x.* from stays x where x.vehicle_id = mv.vehicle_id and x.parc_id = m.ptu_id and x.deleted_at is null
                     order by x.entry_date desc, x.id desc limit 1) s on true
  where m.cancelled_at is null and (p_ptu is null or m.ptu_id = p_ptu)
  group by m.id, p.name
  order by m.date_arrivee desc, m.id desc;
$$;

create or replace function public.stock_ptu_vehicules(p_manifeste bigint, p_ptu bigint)
returns table(manifeste_id bigint, numero_manifeste text, vehicle_id bigint, chassis text, marque text, modele text, annee text, navire text, bl text,
  importateur text, date_arrivee date, entree_ptu date, sortie_ptu date, devenir text, parc_id bigint, parc text, justif_numero text, jours int)
language sql stable security definer set search_path = public as $$
  select * from (
  select distinct on (m.id, v.id) m.id, m.numero, v.id, v.chassis, v.marque, v.modele, v.annee, v.navire, v.bl, v.importateur, v.date_arrivee,
    s.entry_date, s.exit_date,
    case when s.id is null then 'inconnu' when s.exit_date is null then 'au_ptu'
         when s.exit_kind = 'transfert' or s.justif_type = 'Demande soumise dans MMTE' then 'en_parc' else 'enleve' end,
    s.to_parc_id, tp.name, coalesce(s.justif_numero, case when s.justif_type = 'Demande soumise dans MMTE' then 'Demande MMTE' end),
    (coalesce(s.exit_date, current_date) - s.entry_date)::int
  from ptu_manifestes m
  join stock_moves mv on mv.kind = 'entree' and mv.cancelled_at is null and (mv.batch_id = m.batch_id or mv.ptu_manifeste_id = m.id)
  join vehicles v on v.id = mv.vehicle_id and v.deleted_at is null
  left join lateral (select x.* from stays x where x.vehicle_id = v.id and x.parc_id = m.ptu_id and x.deleted_at is null
                     order by x.entry_date desc, x.id desc limit 1) s on true
  left join parcs tp on tp.id = s.to_parc_id
  where m.cancelled_at is null and (p_manifeste is null or m.id = p_manifeste) and (p_ptu is null or m.ptu_id = p_ptu)
  order by m.id, v.id) z
  order by z.date_arrivee desc nulls last, z.chassis;
$$;

revoke all on function public.stock_ptu_cvq(jsonb), public.stock_cvq_desc(text), public.stock_ptu_manifestes(bigint), public.stock_ptu_vehicules(bigint, bigint) from public, anon, authenticated;
grant execute on function public.stock_ptu_cvq(jsonb), public.stock_cvq_desc(text), public.stock_ptu_manifestes(bigint), public.stock_ptu_vehicules(bigint, bigint) to service_role;
