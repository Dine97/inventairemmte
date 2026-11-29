-- 6.28 : manifestes des PTU avec les chiffres du CVQ (vus à quai, écart) ; du plus récent au plus ancien
drop function if exists public.stock_ptu_manifestes(bigint);
create function public.stock_ptu_manifestes(p_ptu bigint)
returns table(id bigint, ptu_id bigint, ptu text, numero text, navire text, date_arrivee date, file_name text, created_by text, created_at timestamptz,
  manifestes int, en_parc int, enleves int, au_ptu int, au_ptu_depuis_max int, source text, vus_a_quai int, ecart int, manifeste_mmte int, cvq_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.ptu_id, p.name, m.numero, m.navire, m.date_arrivee, m.file_name, m.created_by, m.created_at,
    count(distinct mv.vehicle_id)::int,
    count(distinct mv.vehicle_id) filter (where s.exit_kind = 'transfert' or s.justif_type = 'Demande soumise dans MMTE')::int,
    count(distinct mv.vehicle_id) filter (where s.exit_kind in ('sortie', 'manuel') and s.justif_type is distinct from 'Demande soumise dans MMTE')::int,
    count(distinct mv.vehicle_id) filter (where s.id is not null and s.exit_date is null)::int,
    max(current_date - s.entry_date) filter (where s.id is not null and s.exit_date is null)::int,
    m.source, (m.mmte_totaux->>'vq')::int, (m.mmte_totaux->>'ecart')::int, (m.mmte_totaux->>'nb')::int, m.cvq_at
  from ptu_manifestes m
  join parcs p on p.id = m.ptu_id
  left join stock_moves mv on mv.kind = 'entree' and mv.cancelled_at is null and (mv.batch_id = m.batch_id or mv.ptu_manifeste_id = m.id)
  left join lateral (select x.* from stays x where x.vehicle_id = mv.vehicle_id and x.parc_id = m.ptu_id and x.deleted_at is null
                     order by x.entry_date desc, x.id desc limit 1) s on true
  where m.cancelled_at is null and (p_ptu is null or m.ptu_id = p_ptu)
  group by m.id, p.name
  order by m.date_arrivee desc, m.numero desc, m.id desc;
$$;
revoke all on function public.stock_ptu_manifestes(bigint) from public, anon, authenticated;
grant execute on function public.stock_ptu_manifestes(bigint) to service_role;
