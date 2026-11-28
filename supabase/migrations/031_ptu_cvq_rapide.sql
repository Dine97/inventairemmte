-- 6.25 : mouvements du CVQ appliqués directement (sans reconstruction du PTU à chaque manifeste lu dans le désordre des dates).
-- Chaque mouvement reste un mouvement saisi ordinaire : annulable, et rejoué dans l'ordre des dates si le PTU est reconstruit.
create or replace function public.stock_ptu_cvq_moves(p_parc bigint, p_kind text, p_items jsonb, p_motif text, p_justif text, p_manifeste bigint, p_uid text, p_name text)
returns int language plpgsql security definer set search_path = public as $$
declare v_batch bigint := nextval('stock_moves_batch_seq'); r record; n int := 0;
begin
  if p_kind = 'entree' then
    insert into vehicles (chassis, chassis_raw, marque, modele, annee, navire, manifeste, date_arrivee)
    select it->>'chassis', it->>'chassis', nullif(it->>'marque',''), nullif(it->>'modele',''), nullif(it->>'annee',''), nullif(it->>'navire',''), nullif(it->>'manifeste',''), nullif(it->>'date_arrivee','')::date
    from jsonb_array_elements(p_items) it
    where not exists (select 1 from vehicles v where v.chassis = it->>'chassis')
    on conflict (chassis) do nothing;
    update vehicles v set marque = coalesce(v.marque, nullif(it->>'marque','')), modele = coalesce(v.modele, nullif(it->>'modele','')), annee = coalesce(v.annee, nullif(it->>'annee','')),
      navire = coalesce(v.navire, nullif(it->>'navire','')), manifeste = coalesce(v.manifeste, nullif(it->>'manifeste','')), date_arrivee = coalesce(v.date_arrivee, nullif(it->>'date_arrivee','')::date),
      deleted_at = null, updated_at = now()
    from jsonb_array_elements(p_items) it
    where v.chassis = it->>'chassis' and (v.deleted_at is not null or v.marque is null or v.navire is null or v.manifeste is null or v.date_arrivee is null);
  end if;
  insert into stock_moves (parc_id, vehicle_id, kind, move_date, motif, justif_type, source, file_name, batch_id, created_by_uid, created_by_name, ptu_manifeste_id)
  select p_parc, v.id, p_kind, (it->>'date')::date, p_motif, p_justif, 'cvq', 'CVQ MMTE', v_batch, p_uid, p_name, p_manifeste
  from jsonb_array_elements(p_items) it join vehicles v on v.chassis = it->>'chassis';
  for r in select id from stock_moves where batch_id = v_batch order by move_date, id loop
    perform stock_apply_move(r.id); n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.stock_ptu_cvq(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ptu parcs%rowtype; v_m bigint; v_new int := 0; v_dem int := 0; v_enl int := 0; v_date date; v_out date; v_items jsonb;
  norm text := '[\s\-\./_*]'; v_by text := coalesce(p->>'by_name', 'CVQ MMTE');
begin
  select * into v_ptu from parcs where id = (p->>'ptu_id')::bigint and type = 'ptu' and deleted_at is null;
  if v_ptu.id is null then raise exception 'PTU_INCONNU'; end if;
  if coalesce(p->>'numero', '') = '' then raise exception 'MANIFESTE_MANQUANT'; end if;
  perform pg_advisory_xact_lock(v_ptu.id);
  v_date := coalesce(nullif(p->>'date', '')::date, current_date);

  select id into v_m from ptu_manifestes where ptu_id = v_ptu.id and numero = p->>'numero' and cancelled_at is null order by (source = 'cvq') desc, id limit 1;
  if v_m is null then
    insert into ptu_manifestes(ptu_id, numero, navire, date_arrivee, file_name, nb, source, mmte_id, created_by)
    values (v_ptu.id, p->>'numero', nullif(p->>'navire', ''), v_date, 'CVQ MMTE', 0, 'cvq', nullif(p->>'mmte_id', '')::int, v_by)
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

  select coalesce(jsonb_agg(jsonb_build_object('chassis', t.chassis, 'date', t.d,
           'marque', initcap(nullif(stock_cvq_desc(t.it->>'description')->>'marque', '')), 'modele', stock_cvq_desc(t.it->>'description')->>'modele',
           'annee', stock_cvq_desc(t.it->>'description')->>'annee', 'navire', nullif(p->>'navire', ''), 'manifeste', p->>'numero', 'date_arrivee', v_date)), '[]')
  into v_items
  from t_cvq t
  where not exists (select 1 from stock_moves mv join vehicles v on v.id = mv.vehicle_id
                    where v.chassis = t.chassis and mv.parc_id = v_ptu.id and mv.kind = 'entree' and mv.cancelled_at is null
                      and (mv.ptu_manifeste_id = v_m or mv.batch_id = (select batch_id from ptu_manifestes where id = v_m)));
  if jsonb_array_length(v_items) > 0 then
    v_new := stock_ptu_cvq_moves(v_ptu.id, 'entree', v_items, 'Manifeste ' || (p->>'numero') || ' (CVQ MMTE)', null, v_m, p->>'by_uid', v_by);
  end if;

  update vehicles v set data = coalesce(v.data, '{}'::jsonb) || jsonb_build_object('cvq', jsonb_strip_nulls(jsonb_build_object(
      'ptu', v_ptu.name, 'manifeste', p->>'numero', 'navire', nullif(p->>'navire', ''), 'besc', nullif(t.it->>'besc', ''), 'description', nullif(t.it->>'description', ''),
      'destination', stock_cvq_desc(t.it->>'description')->>'destination', 'poids', nullif(t.it->>'poids', ''), 'date', t.d, 'at', now()))), updated_at = now()
  from t_cvq t where v.chassis = t.chassis and v.deleted_at is null
    and (v.data->'cvq'->>'manifeste' is distinct from p->>'numero' or v.data->'cvq'->>'besc' is distinct from nullif(t.it->>'besc', ''));

  v_out := case when coalesce((p->>'initial')::boolean, false) then coalesce((select max(d) from t_cvq), v_date) else current_date end;

  select coalesce(jsonb_agg(jsonb_build_object('chassis', v.chassis, 'date', greatest(v_out, s.entry_date))), '[]') into v_items
  from (select distinct coalesce(a.chassis, upper(regexp_replace(x, norm, '', 'g'))) as c
        from jsonb_array_elements_text(coalesce(p->'demandes', '[]')) x left join chassis_aliases a on a.alias = upper(regexp_replace(x, norm, '', 'g'))
        where upper(x) not like 'NON-D%') dm
  join vehicles v on v.chassis = dm.c
  join stays s on s.vehicle_id = v.id and s.parc_id = v_ptu.id and s.exit_date is null and s.deleted_at is null;
  if jsonb_array_length(v_items) > 0 then
    v_dem := stock_ptu_cvq_moves(v_ptu.id, 'sortie', v_items, 'Demande soumise dans MMTE (manifeste ' || (p->>'numero') || ')', 'Demande soumise dans MMTE', v_m, p->>'by_uid', v_by);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('chassis', v.chassis, 'date', greatest(v_out, s.entry_date))), '[]') into v_items
  from (select distinct upper(regexp_replace(x, norm, '', 'g')) as c from jsonb_array_elements_text(coalesce(p->'enleves', '[]')) x) dm
  join vehicles v on v.chassis = dm.c
  join stays s on s.vehicle_id = v.id and s.parc_id = v_ptu.id and s.exit_date is null and s.deleted_at is null;
  if jsonb_array_length(v_items) > 0 then
    v_enl := stock_ptu_cvq_moves(v_ptu.id, 'sortie', v_items, 'Enlèvement direct (MMTE, manifeste ' || (p->>'numero') || ')', 'Enlèvement direct (MMTE)', v_m, p->>'by_uid', v_by);
  end if;

  update ptu_manifestes set nb = (select count(distinct mv.vehicle_id) from stock_moves mv where mv.kind = 'entree' and mv.cancelled_at is null and (mv.ptu_manifeste_id = v_m or mv.batch_id = ptu_manifestes.batch_id)),
    batch_id = coalesce(batch_id, (select min(batch_id) from stock_moves where ptu_manifeste_id = v_m and kind = 'entree')),
    navire = coalesce(navire, nullif(p->>'navire', '')), mmte_id = coalesce(nullif(p->>'mmte_id', '')::int, mmte_id),
    mmte_totaux = coalesce(p->'totaux', mmte_totaux), cvq_at = now()
  where id = v_m;
  return jsonb_build_object('manifeste_id', v_m, 'entrees', v_new, 'demandes', v_dem, 'enleves', v_enl);
end $$;

revoke all on function public.stock_ptu_cvq_moves(bigint, text, jsonb, text, text, bigint, text, text), public.stock_ptu_cvq(jsonb) from public, anon, authenticated;
grant execute on function public.stock_ptu_cvq_moves(bigint, text, jsonb, text, text, bigint, text, text), public.stock_ptu_cvq(jsonb) to service_role;
