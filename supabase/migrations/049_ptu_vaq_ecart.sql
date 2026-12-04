-- 6.44.1 : VAQ / écart cohérents avec les listes lues (totaux MMTE parfois lus avant le détail)
create or replace function public.stock_ptu_manifestes(p_ptu bigint)
returns table(id bigint, ptu_id bigint, ptu text, numero text, navire text, date_arrivee date, file_name text, created_by text, created_at timestamptz,
  manifestes integer, en_parc integer, enleves integer, au_ptu integer, au_ptu_depuis_max integer, source text, vus_a_quai integer, ecart integer, manifeste_mmte integer,
  cvq_at timestamptz, attente integer, enleves_ptu integer)
language sql stable security definer set search_path = public as $$
  select m.id, m.ptu_id, p.name, m.numero, m.navire, m.date_arrivee, m.file_name, m.created_by, m.created_at,
    count(distinct mv.vehicle_id)::int,
    count(distinct mv.vehicle_id) filter (where s.exit_date is not null and (s.exit_kind = 'transfert' or e.recu_at is not null
      or s.justif_type in ('Constat de réception (MMTE)', 'Reçu au parc (fichier du parc)', 'Présent au registre MMTE du parc')))::int,
    count(distinct mv.vehicle_id) filter (where s.exit_date is not null and s.exit_kind is distinct from 'transfert' and e.recu_at is null
      and s.justif_type is distinct from 'Constat de réception (MMTE)' and s.justif_type is distinct from 'Reçu au parc (fichier du parc)'
      and s.justif_type is distinct from 'Présent au registre MMTE du parc' and s.justif_type is distinct from 'Constat d''enlèvement (MMTE)')::int,
    count(distinct mv.vehicle_id) filter (where s.id is not null and s.exit_date is null)::int,
    max(current_date - s.entry_date) filter (where s.id is not null and s.exit_date is null)::int,
    m.source,
    -- 6.44.1 : VAQ et écart d'après nos listes lues dans le CVQ quand elles sont plus récentes que les totaux MMTE
    case when m.mmte_totaux ? 'vq' or count(distinct mv.vehicle_id) > 0 then greatest(coalesce((m.mmte_totaux->>'vq')::int, 0), count(distinct mv.vehicle_id)::int) end,
    case when m.mmte_totaux ? 'nb' then greatest(0, (m.mmte_totaux->>'nb')::int - greatest(coalesce((m.mmte_totaux->>'vq')::int, 0), count(distinct mv.vehicle_id)::int)) else (m.mmte_totaux->>'ecart')::int end,
    (m.mmte_totaux->>'nb')::int, m.cvq_at,
    count(distinct mv.vehicle_id) filter (where s.id is not null and s.exit_date is null and e.demande_at is not null)::int,
    count(distinct mv.vehicle_id) filter (where s.exit_date is not null and s.justif_type = 'Constat d''enlèvement (MMTE)' and e.recu_at is null)::int
  from ptu_manifestes m
  join parcs p on p.id = m.ptu_id
  left join stock_moves mv on mv.kind = 'entree' and mv.cancelled_at is null and (mv.batch_id = m.batch_id or mv.ptu_manifeste_id = m.id)
  left join lateral (select x.* from stays x where x.vehicle_id = mv.vehicle_id and x.parc_id = m.ptu_id and x.deleted_at is null order by x.entry_date desc, x.id desc limit 1) s on true
  left join ptu_etats e on e.vehicle_id = mv.vehicle_id and e.ptu_id = m.ptu_id
  where m.cancelled_at is null and (p_ptu is null or m.ptu_id = p_ptu)
  group by m.id, p.name
  order by m.date_arrivee desc, m.numero desc, m.id desc;
$$;
revoke all on function public.stock_ptu_manifestes(bigint) from public, anon, authenticated;
grant execute on function public.stock_ptu_manifestes(bigint) to service_role;
