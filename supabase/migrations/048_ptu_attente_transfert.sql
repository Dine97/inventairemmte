-- 6.43 : un véhicule ne quitte le PTU que sur preuve. Une demande validée = « en attente de transfert » (toujours au PTU).
-- Sortie du PTU : constat d'enlèvement du manutentionnaire (MMTE), constat de réception d'un parc (MMTE),
-- véhicule déclaré dans le fichier d'un parc, ou présent dans l'onglet Entrées du registre MMTE d'un parc. Enlèvement direct : liste « Enlèvements » du CVQ.

create table if not exists public.ptu_etats (
  vehicle_id bigint not null references vehicles(id) on delete cascade,
  ptu_id bigint not null references parcs(id) on delete cascade,
  demande_at date, enleve_at date, enleve_par text, recu_at date, recu_par text, updated_at timestamptz not null default now(),
  primary key (vehicle_id, ptu_id));
alter table public.ptu_etats enable row level security;

-- « le 09 septembre 2026 07h44:54 » → date
create or replace function public.stock_fr_texte_date(t text) returns date language plpgsql immutable as $$
declare m text[]; mo int;
begin
  m := regexp_match(lower(coalesce(t, '')), 'le (\d{1,2}) (janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre) (\d{4})');
  if m is null then return null; end if;
  mo := case left(translate(m[2], 'éû', 'eu'), 4) when 'janv' then 1 when 'fevr' then 2 when 'mars' then 3 when 'avri' then 4 when 'mai' then 5 when 'juin' then 6
    when 'juil' then 7 when 'aout' then 8 when 'sept' then 9 when 'octo' then 10 when 'nove' then 11 when 'dece' then 12 end;
  return make_date(m[3]::int, mo, m[1]::int);
exception when others then return null;
end $$;

-- constats lus dans la fiche MMTE : (type, date, par)
create or replace function public.stock_mmte_constats(p_mmte jsonb)
returns table(typ text, d date, par text) language sql immutable as $$
  select case when h->>'etape' ilike 'CONSTAT D%ENLEVEMENT MANUTENTIONNAIRE%' then 'enl_ptu' when h->>'etape' ilike 'CONSTAT DE RECEPTION%' then 'reception'
              when h->>'etape' ilike 'CONSTAT D%ENLEVEMENT EXPLOITANT%' then 'enl_parc' end,
         stock_fr_texte_date(x), nullif(trim((regexp_match(x, '\spar\s+(.+?)\.?\s*$'))[1]), '')
  from jsonb_array_elements(coalesce(p_mmte->'historique', '[]')) h, jsonb_array_elements_text(coalesce(h->'details', '[]')) x
  where coalesce((h->>'existe')::boolean, false) and h->>'etape' ilike 'CONSTAT%' and stock_fr_texte_date(x) is not null;
$$;

-- résout la situation au PTU des châssis donnés (null = tous les véhicules au PTU)
create or replace function public.stock_ptu_resoudre(p_chassis text[])
returns int language plpgsql security definer set search_path = public as $$
declare g record; n int := 0;
begin
  drop table if exists t_pr;
  create temp table t_pr on commit drop as
  with s as (
    select s.id stay_id, s.vehicle_id, s.parc_id ptu_id, s.entry_date, s.exit_date, s.justif_type, v.chassis
    from stays s join parcs p on p.id = s.parc_id and p.type = 'ptu' join vehicles v on v.id = s.vehicle_id and v.deleted_at is null
    where s.deleted_at is null and (p_chassis is null or v.chassis = any(p_chassis))
      and (s.exit_date is null or s.justif_type = 'Constat d''enlèvement (MMTE)')),
  c as (select s.stay_id, k.* from s join sync_chassis sc on sc.chassis = s.chassis, lateral stock_mmte_constats(sc.mmte) k where k.d >= s.entry_date)
  select s.*,
    (select min(d) from c where c.stay_id = s.stay_id and c.typ = 'enl_ptu') enl,
    (select par from c where c.stay_id = s.stay_id and c.typ = 'enl_ptu' order by d limit 1) enl_par,
    (select min(d) from c where c.stay_id = s.stay_id and c.typ = 'reception') rec,
    (select par from c where c.stay_id = s.stay_id and c.typ = 'reception' order by d limit 1) rec_par,
    o.entry_date o_date, o.parc o_parc,
    (select co.company_name from mmte_registre_lignes rl join mmte_registres co on co.company_id = rl.company_id and co.parc_id is not null where rl.chassis = s.chassis limit 1) reg
  from s
  left join lateral (select x.entry_date, pp.name parc from stays x join parcs pp on pp.id = x.parc_id and pp.type is distinct from 'ptu'
                     where x.vehicle_id = s.vehicle_id and x.deleted_at is null and x.entry_date >= s.entry_date order by x.entry_date limit 1) o on true;

  -- mémoire des constats (pour l'affichage), y compris après la sortie
  insert into ptu_etats(vehicle_id, ptu_id, enleve_at, enleve_par, recu_at, recu_par)
  select vehicle_id, ptu_id, enl, enl_par, coalesce(rec, o_date), coalesce(rec_par, o_parc) from t_pr where enl is not null or rec is not null or o_date is not null
  on conflict (vehicle_id, ptu_id) do update set enleve_at = coalesce(excluded.enleve_at, ptu_etats.enleve_at), enleve_par = coalesce(excluded.enleve_par, ptu_etats.enleve_par),
    recu_at = coalesce(excluded.recu_at, ptu_etats.recu_at), recu_par = coalesce(excluded.recu_par, ptu_etats.recu_par), updated_at = now();

  -- sorties du PTU sur preuve (séjours encore ouverts)
  for g in
    select ptu_id, j, jsonb_agg(jsonb_build_object('chassis', chassis, 'date', greatest(dt, entry_date))) items from (
      select t.*, case when enl is not null then 'Constat d''enlèvement (MMTE)' when rec is not null then 'Constat de réception (MMTE)'
                       when o_date is not null then 'Reçu au parc (fichier du parc)' else 'Présent au registre MMTE du parc' end j,
             coalesce(least(enl, rec, o_date), (select e.demande_at from ptu_etats e where e.vehicle_id = t.vehicle_id and e.ptu_id = t.ptu_id), current_date) dt
      from t_pr t where exit_date is null and (enl is not null or rec is not null or o_date is not null or reg is not null)) z
    group by ptu_id, j
  loop
    n := n + stock_ptu_cvq_moves(g.ptu_id, 'sortie', g.items, g.j, g.j, null, null, 'Constats MMTE');
  end loop;
  return n;
end $$;
revoke all on function public.stock_ptu_resoudre(text[]) from public, anon, authenticated;
grant execute on function public.stock_ptu_resoudre(text[]) to service_role;

-- lecture du CVQ : une demande validée ne fait plus sortir du PTU
do $$
declare src text;
begin
  src := pg_get_functiondef('public.stock_ptu_cvq'::regproc);
  src := replace(src, $a$    v_dem := stock_ptu_cvq_moves(v_ptu.id, 'sortie', v_items, 'Demande soumise dans MMTE (manifeste ' || (p->>'numero') || ')', 'Demande soumise dans MMTE', v_m, p->>'by_uid', v_by);$a$,
    $a$    -- 6.43 : formalités faites, véhicule toujours au PTU (en attente de transfert)
    insert into ptu_etats(vehicle_id, ptu_id, demande_at)
    select v.id, v_ptu.id, (it->>'date')::date from jsonb_array_elements(v_items) it join vehicles v on v.chassis = it->>'chassis'
    on conflict (vehicle_id, ptu_id) do update set demande_at = coalesce(ptu_etats.demande_at, excluded.demande_at), updated_at = now();
    get diagnostics v_dem = row_count;
    perform stock_ptu_resoudre(array(select it->>'chassis' from jsonb_array_elements(v_items) it));$a$);
  if position('6.43' in src) = 0 then raise exception 'stock_ptu_cvq : remplacement impossible'; end if;
  execute src;
end $$;

-- devenir au PTU
drop function if exists public.stock_ptu_vehicules(bigint, bigint);
create function public.stock_ptu_vehicules(p_manifeste bigint, p_ptu bigint)
returns table(manifeste_id bigint, numero_manifeste text, vehicle_id bigint, chassis text, marque text, modele text, annee text, navire text, bl text, importateur text,
  date_arrivee date, entree_ptu date, sortie_ptu date, devenir text, parc_id bigint, parc text, justif_numero text, jours integer, demande_at date, enleve_at date, recu_at date)
language sql stable security definer set search_path = public as $$
  select * from (
  select distinct on (m.id, v.id) m.id, m.numero, v.id, v.chassis, v.marque, v.modele, v.annee, v.navire, v.bl, v.importateur, v.date_arrivee,
    s.entry_date, s.exit_date,
    case when s.id is null then 'inconnu'
         when s.exit_date is null then case when e.demande_at is not null then 'attente' else 'au_ptu' end
         when s.exit_kind = 'transfert' or e.recu_at is not null or s.justif_type in ('Constat de réception (MMTE)', 'Reçu au parc (fichier du parc)', 'Présent au registre MMTE du parc') then 'en_parc'
         when s.justif_type = 'Constat d''enlèvement (MMTE)' then 'enleve_ptu'
         else 'enleve' end,
    s.to_parc_id, coalesce(tp.name, e.recu_par), s.justif_numero,
    (coalesce(s.exit_date, current_date) - s.entry_date)::int, e.demande_at, e.enleve_at, e.recu_at
  from ptu_manifestes m
  join stock_moves mv on mv.kind = 'entree' and mv.cancelled_at is null and (mv.batch_id = m.batch_id or mv.ptu_manifeste_id = m.id)
  join vehicles v on v.id = mv.vehicle_id and v.deleted_at is null
  left join lateral (select x.* from stays x where x.vehicle_id = v.id and x.parc_id = m.ptu_id and x.deleted_at is null order by x.entry_date desc, x.id desc limit 1) s on true
  left join ptu_etats e on e.vehicle_id = v.id and e.ptu_id = m.ptu_id
  left join parcs tp on tp.id = s.to_parc_id
  where m.cancelled_at is null and (p_manifeste is null or m.id = p_manifeste) and (p_ptu is null or m.ptu_id = p_ptu)
  order by m.id, v.id) z
  order by z.date_arrivee desc nulls last, z.chassis;
$$;
revoke all on function public.stock_ptu_vehicules(bigint, bigint) from public, anon, authenticated;
grant execute on function public.stock_ptu_vehicules(bigint, bigint) to service_role;

drop function if exists public.stock_ptu_manifestes(bigint);
create function public.stock_ptu_manifestes(p_ptu bigint)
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
    m.source, (m.mmte_totaux->>'vq')::int, (m.mmte_totaux->>'ecart')::int, (m.mmte_totaux->>'nb')::int, m.cvq_at,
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

-- Correction du passé (exécutée le 04/12/2026) :
--   1) ptu_etats.demande_at = date des sorties « Demande soumise dans MMTE » (13 495) ;
--   2) stock_cancel_moves(...) de ces sorties, PTU 49 puis 50 (séjours rouverts) ;
--   3) stock_ptu_resoudre(null) : sorties sur preuve (constats MMTE, fichier du parc, registre MMTE) ;
--   4) sync_enqueue des véhicules en attente de transfert (MMTE, motif « mouvement », priorité 4).
