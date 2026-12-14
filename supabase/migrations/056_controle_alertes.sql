-- 6.50 : contrôle à l'import d'après l'historique MMTE (lecture seule) et page Alertes (lecture seule).

-- nom de parc MMTE (« PARC ASSCOMAR ») ↔ nom de nos parcs (« ASSCOMAR »)
create or replace function public.stock_parc_match(p_mmte text, p_parc text) returns boolean language sql immutable as $$
  select case when coalesce(p_mmte, '') = '' or coalesce(p_parc, '') = '' then false else
    (select a like '%' || b || '%' or b like '%' || a || '%' from (select
       regexp_replace(regexp_replace(upper(p_mmte), '^PARC\s+|\s+PARC$', '', 'g'), '[^A-Z0-9]', '', 'g') a,
       regexp_replace(regexp_replace(upper(p_parc), '^PARC\s+|\s+PARC$', '', 'g'), '[^A-Z0-9]', '', 'g') b) z where length(a) >= 3 and length(b) >= 3) end;
$$;

create or replace function public.stock_mmte_declare(p_mmte jsonb) returns boolean language sql immutable as $$
  select exists (select 1 from jsonb_array_elements(coalesce(p_mmte->'historique', '[]')) h where h->>'etape' ilike 'DECLARATION%' and coalesce((h->>'existe')::boolean, false));
$$;

-- 7 · ce que disent MMTE et le GUCE des entrées et des absents d'un fichier de parc
create or replace function public.stock_import_controle(p_parc text, p_entrees text[], p_absents text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  with e as (
    select c.ch, sc.mmte, (sc.mmte is null or coalesce(sc.mmte->>'etat', '') <> 'trouve') non_lu,
      (select k.d from stock_mmte_constats(sc.mmte) k where k.typ = 'reception' and stock_parc_match(k.par, p_parc) order by k.d desc limit 1) rec_ici,
      (select jsonb_build_object('chassis', c.ch, 'parc', k.par, 'date', k.d) from stock_mmte_constats(sc.mmte) k where k.typ = 'reception' and not stock_parc_match(k.par, p_parc) order by k.d desc limit 1) rec_ailleurs
    from (select distinct upper(x) ch from unnest(coalesce(p_entrees, '{}')) x) c left join sync_chassis sc on sc.chassis = c.ch),
  a as (
    select c.ch, sc.mmte, (sc.mmte is null or coalesce(sc.mmte->>'etat', '') <> 'trouve') non_lu, stock_mmte_declare(sc.mmte) decl,
      (select k.d from stock_mmte_constats(sc.mmte) k where k.typ = 'enl_parc' order by k.d desc limit 1) enl,
      (select k.par from stock_mmte_constats(sc.mmte) k where k.typ = 'enl_parc' order by k.d desc limit 1) enl_par
    from (select distinct upper(x) ch from unnest(coalesce(p_absents, '{}')) x) c left join sync_chassis sc on sc.chassis = c.ch),
  a2 as (select a.*, (select jsonb_build_object('parc', k.par, 'date', k.d) from stock_mmte_constats(a.mmte) k
                      where k.typ = 'reception' and not stock_parc_match(k.par, p_parc) and (a.enl is null or k.d >= a.enl) order by k.d desc limit 1) rec_autre from a)
  select jsonb_build_object(
    'entrees', jsonb_build_object(
      'recu_ici', coalesce((select jsonb_agg(ch) from e where not non_lu and rec_ici is not null), '[]'),
      'recu_ailleurs', coalesce((select jsonb_agg(rec_ailleurs) from e where not non_lu and rec_ici is null and rec_ailleurs is not null), '[]'),
      'sans_reception', coalesce((select jsonb_agg(ch) from e where not non_lu and rec_ici is null and rec_ailleurs is null), '[]'),
      'non_lu', coalesce((select jsonb_agg(ch) from e where non_lu), '[]')),
    'absents', jsonb_build_object(
      'declare', coalesce((select jsonb_agg(ch) from a2 where not non_lu and decl), '[]'),
      'transfere', coalesce((select jsonb_agg(rec_autre || jsonb_build_object('chassis', ch)) from a2 where not non_lu and not decl and rec_autre is not null), '[]'),
      'enleve', coalesce((select jsonb_agg(jsonb_build_object('chassis', ch, 'date', enl, 'par', enl_par)) from a2 where not non_lu and not decl and rec_autre is null and enl is not null), '[]'),
      'aucune', coalesce((select jsonb_agg(ch) from a2 where not non_lu and not decl and rec_autre is null and enl is null), '[]'),
      'non_lu', coalesce((select jsonb_agg(ch) from a2 where non_lu), '[]'))) into r;
  return r;
end $$;

-- 8 · alertes (rien n'est modifié)
create or replace function public.stock_alertes(p_seuil int, p_duree int, p_ptu int, p_transfert int, p_ecart int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'depot', coalesce((select jsonb_agg(x order by x.depot) from (
        select v.id vehicle_id, v.chassis, p.name parc, coalesce(v.mmte_depot_date, stock_depot_calc(v.date_arrivee, p_duree)) depot
        from vehicles v join parcs p on p.id = v.current_parc_id and p.type is distinct from 'ptu'
        where v.deleted_at is null and coalesce(v.mmte_depot_date, stock_depot_calc(v.date_arrivee, p_duree)) between current_date and current_date + p_seuil limit 3000) x), '[]'),
    'ptu_attente', coalesce((select jsonb_agg(x order by x.jours desc) from (
        select v.id vehicle_id, v.chassis, p.name parc, e.demande_at, (current_date - e.demande_at) jours
        from stays s join parcs p on p.id = s.parc_id and p.type = 'ptu' join vehicles v on v.id = s.vehicle_id and v.deleted_at is null
        join ptu_etats e on e.vehicle_id = s.vehicle_id and e.ptu_id = s.parc_id
        where s.exit_date is null and s.deleted_at is null and e.demande_at <= current_date - p_ptu limit 3000) x), '[]'),
    'sans_reception', coalesce((select jsonb_agg(x order by x.jours desc) from (
        select v.id vehicle_id, v.chassis, lp.name parc, k.d enleve_le, k.par, (current_date - k.d) jours
        from vehicles v join sync_chassis sc on sc.chassis = v.chassis
        cross join lateral (select kk.d, kk.par from stock_mmte_constats(sc.mmte) kk where kk.typ = 'enl_parc' order by kk.d desc limit 1) k
        left join lateral (select pp.name from stays s join parcs pp on pp.id = s.parc_id and pp.type is distinct from 'ptu' where s.vehicle_id = v.id and s.deleted_at is null order by s.exit_date desc nulls first limit 1) lp on true
        where v.deleted_at is null and v.current_parc_id is null and k.d <= current_date - p_transfert and not stock_mmte_declare(sc.mmte)
          and not exists (select 1 from stock_mmte_constats(sc.mmte) r where r.typ = 'reception' and r.d >= k.d) limit 3000) x), '[]'),
    'sans_ptu', coalesce((select jsonb_agg(x) from (
        select distinct on (v.id) v.id vehicle_id, v.chassis, p.name parc, i.stock_date import_du
        from imports i cross join lateral jsonb_array_elements(coalesce(i.anomalies, '[]')) a cross join lateral jsonb_array_elements_text(coalesce(a->'items', '[]')) c
        join vehicles v on v.chassis = c and v.deleted_at is null and v.current_parc_id = i.parc_id join parcs p on p.id = i.parc_id
        where i.status = 'valide' and a->>'code' = 'entree_sans_ptu' and i.created_at > now() - interval '120 days'
          and not exists (select 1 from stays s join parcs pp on pp.id = s.parc_id and pp.type = 'ptu' where s.vehicle_id = v.id and s.deleted_at is null)
        order by v.id, i.stock_date desc limit 3000) x), '[]'),
    'ecart_dates', coalesce((select jsonb_agg(x order by abs(x.ecart) desc) from (
        select v.id vehicle_id, v.chassis, p.name parc, v.date_arrivee_parc date_parc, v.date_arrivee date_mmte, (v.date_arrivee_parc - v.date_arrivee) ecart
        from vehicles v join parcs p on p.id = v.current_parc_id and p.type is distinct from 'ptu'
        where v.deleted_at is null and v.date_arrivee_src = 'mmte' and v.date_arrivee_parc is not null and abs(v.date_arrivee_parc - v.date_arrivee) >= p_ecart limit 3000) x), '[]'));
$$;
revoke all on function public.stock_import_controle(text, text[], text[]) from public, anon, authenticated;
revoke all on function public.stock_alertes(int, int, int, int, int) from public, anon, authenticated;
grant execute on function public.stock_import_controle(text, text[], text[]) to service_role;
grant execute on function public.stock_alertes(int, int, int, int, int) to service_role;
