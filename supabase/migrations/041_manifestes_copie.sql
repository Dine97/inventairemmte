-- 6.30 : la vue par manifeste prend aussi le manifeste de la copie de la page Châssis de MMTE, et le nombre de véhicules du manifeste dans MMTE
create or replace function public.stock_manifests_mmte(p_ref date, p_duree int, p_seuil int, p_mmte boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  with o as (
    select coalesce(nullif(sc.mmte->'liste'->>'MANIFESTE', ''), nullif(mc.manifeste, ''), nullif(v.data->'cvq'->>'manifeste', ''), '(pas encore lu dans MMTE)') as manifeste,
      nullif(v.manifeste, '') as m_parc, coalesce(nullif(v.data->'cvq'->>'navire', ''), nullif(v.navire, '')) as navire, v.bl, s.parc_id, p.name as parc, p.type as ptype,
      coalesce(nullif(v.data->'mmte'->>'date_arrivee', '')::date, v.date_arrivee) as arr,
      case when v.mmte_depot_date is not null then v.mmte_depot_date when v.date_arrivee is not null then v.date_arrivee + p_duree end as dep
    from stays s join vehicles v on v.id = s.vehicle_id and v.deleted_at is null join parcs p on p.id = s.parc_id
    left join sync_chassis sc on sc.chassis = v.chassis
    left join mmte_chassis mc on mc.chassis = v.chassis
    where s.exit_date is null and s.deleted_at is null),
  pm as (select distinct on (m.numero) m.numero, m.navire, m.date_arrivee, m.mmte_totaux, p.name as ptu from ptu_manifestes m join parcs p on p.id = m.ptu_id
         where m.cancelled_at is null and m.source = 'cvq' order by m.numero, m.cvq_at desc nulls last)
  select coalesce(jsonb_agg(x order by (x.manifeste like '(%') , x.date_mmte desc nulls last, x.presents desc), '[]'::jsonb) from (
    select o.manifeste, count(*) as presents,
      count(*) filter (where o.ptype = 'ptu') as au_ptu,
      case when coalesce(max(pm.navire), max(mm.navire)) is not null then array[coalesce(max(pm.navire), max(mm.navire))] else (array_agg(distinct o.navire) filter (where o.navire is not null))[1:3] end as navires,
      coalesce(max(pm.date_arrivee), max(mm.date_enreg)) as date_mmte, max(pm.ptu) as ptu, bool_or(mm.numero is not null or pm.numero is not null) as connu_mmte,
      max((pm.mmte_totaux->>'vq')::int) as vus_a_quai, max((pm.mmte_totaux->>'demandes')::int) as demandes,
      count(distinct o.parc_id) filter (where o.ptype <> 'ptu') as nb_parcs, (array_agg(distinct o.parc order by o.parc) filter (where o.ptype <> 'ptu'))[1:12] as parcs,
      min(o.arr) as arrivee_min, max(o.arr) as arrivee_max, min(o.dep) as depot_min,
      count(*) filter (where o.dep <= p_ref and o.ptype <> 'ptu') as depot,
      count(*) filter (where o.dep > p_ref and o.dep <= p_ref + p_seuil and o.ptype <> 'ptu') as bientot,
      count(*) filter (where o.dep is null) as sans_date,
      count(*) filter (where o.m_parc is not null and o.manifeste not like '(%' and o.m_parc <> o.manifeste) as ecart_parc,
      count(*) filter (where o.m_parc is null and o.manifeste not like '(%') as complete_mmte,
      count(distinct o.bl) as nb_bl,
      (select count(*) from mmte_chassis z where z.manifeste = o.manifeste) as manifestes_mmte
    from o left join pm on pm.numero = o.manifeste left join mmte_manifestes mm on mm.numero = o.manifeste
    group by o.manifeste) x;
$$;

create or replace function public.stock_manifest_vehicles_mmte(p_manifeste text)
returns table(vehicle_id bigint, stay_id bigint, chassis text, marque text, modele text, annee text, parc text, ptype text, manifeste_parc text, navire text, bl text,
  date_arrivee date, mmte_depot_date date, current_parc_id bigint, besc text, destination text, mmte_at timestamptz)
language sql stable security definer set search_path = public as $$
  select v.id, s.id, v.chassis, v.marque, v.modele, v.annee, p.name, p.type, nullif(v.manifeste, ''), coalesce(nullif(v.data->'cvq'->>'navire', ''), v.navire), coalesce(nullif(sc.mmte->'liste'->>'N° NUMÉRO BL', ''), mc.bl, v.bl),
    coalesce(nullif(v.data->'mmte'->>'date_arrivee', '')::date, v.date_arrivee), v.mmte_depot_date, v.current_parc_id,
    coalesce(nullif(sc.mmte->'liste'->>'BESC', ''), mc.besc, v.data->'cvq'->>'besc'), v.data->'cvq'->>'destination', coalesce(sc.mmte_at, mc.vu_at)
  from stays s join vehicles v on v.id = s.vehicle_id and v.deleted_at is null join parcs p on p.id = s.parc_id
  left join sync_chassis sc on sc.chassis = v.chassis
  left join mmte_chassis mc on mc.chassis = v.chassis
  where s.exit_date is null and s.deleted_at is null
    and coalesce(nullif(sc.mmte->'liste'->>'MANIFESTE', ''), nullif(mc.manifeste, ''), nullif(v.data->'cvq'->>'manifeste', ''), '(pas encore lu dans MMTE)') = p_manifeste
  order by p.name, v.chassis;
$$;
