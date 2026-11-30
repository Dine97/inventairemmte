-- 6.36 : la date de référence d'un véhicule est la date d'enregistrement du manifeste dans MMTE (c'est sur elle que MMTE
-- calcule la date de dépôt). La date écrite dans le fichier du parc est gardée à titre d'information (date_arrivee_parc).
alter table public.vehicles add column if not exists date_arrivee_src text not null default 'parc';
alter table public.vehicles add column if not exists date_arrivee_parc date;
alter table public.vehicles add column if not exists date_arrivee_mmte_src text;

-- Recale date_arrivee (= enregistrement du manifeste MMTE) et mmte_depot_date (dépôt MMTE, sinon même jour l'année suivante)
-- Sources, dans l'ordre : copie de la page Châssis, registre MMTE, fiche MMTE lue, fiche gardée, CVQ des PTU, liste des manifestes.
create or replace function public.stock_mmte_dates_chassis(p_chassis text[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform set_config('stock.mmte_dates', 'on', true);
  with s as (
    select v.id,
      x.enreg, x.depot, x.src
    from vehicles v
    left join mmte_chassis mc on mc.chassis = v.chassis
    left join lateral (select r.enreg, r.depot from mmte_registre_lignes r where r.chassis = v.chassis and r.enreg is not null order by r.vu_at desc limit 1) rl on true
    left join sync_chassis sc on sc.chassis = v.chassis
    left join lateral (select m.date_arrivee from ptu_manifestes m where m.numero = nullif(v.data->'cvq'->>'manifeste', '') and m.cancelled_at is null and m.date_arrivee is not null order by m.cvq_at desc nulls last limit 1) pm on true
    left join lateral (select m.date_enreg from mmte_manifestes m where m.numero = coalesce(nullif(v.data->'cvq'->>'manifeste', ''), mc.manifeste, nullif(sc.mmte->'liste'->>'MANIFESTE', ''), v.manifeste) and m.date_enreg is not null limit 1) mm on true
    cross join lateral (select * from (values
        (1, mc.enreg, mc.depot, 'copie'),
        (2, rl.enreg, rl.depot, 'registre'),
        (3, stock_fr_date(sc.mmte->'liste'->>'DATE D''ENREGISTREMENT'), stock_fr_date(sc.mmte->'liste'->>'DATE DÉPÔT'), 'fiche'),
        (4, case when v.data->'mmte'->>'date_arrivee' ~ '^\d{4}-\d{2}-\d{2}' then left(v.data->'mmte'->>'date_arrivee', 10)::date end,
            case when v.data->'mmte'->>'depot' ~ '^\d{4}-\d{2}-\d{2}' then left(v.data->'mmte'->>'depot', 10)::date end, 'fiche'),
        (5, pm.date_arrivee, null::date, 'cvq'),
        (6, mm.date_enreg, null::date, 'manifeste')) t(rang, enreg, depot, src)
      where t.enreg is not null order by rang limit 1) x
    where v.deleted_at is null and (p_chassis is null or v.chassis = any(p_chassis))
      and not ('date_arrivee' = any(coalesce(v.locked_fields, '{}')))),
  u as (
    update vehicles v set
      date_arrivee_parc = case when v.date_arrivee_src <> 'mmte' then v.date_arrivee else v.date_arrivee_parc end,
      date_arrivee = s.enreg,
      date_arrivee_src = 'mmte',
      date_arrivee_mmte_src = s.src,
      mmte_depot_date = coalesce(s.depot, case when v.date_arrivee_src = 'mmte' and v.date_arrivee = s.enreg then v.mmte_depot_date end, (s.enreg + interval '1 year')::date),
      updated_at = now()
    from s
    where v.id = s.id
      and (v.date_arrivee is distinct from s.enreg or v.date_arrivee_src <> 'mmte' or v.date_arrivee_mmte_src is distinct from s.src
           or (s.depot is not null and v.mmte_depot_date is distinct from s.depot)
           or (s.depot is null and v.mmte_depot_date is null))
    returning 1)
  select count(*) into n from u;
  return n;
end $$;
revoke all on function public.stock_mmte_dates_chassis(text[]) from public, anon, authenticated;
grant execute on function public.stock_mmte_dates_chassis(text[]) to service_role;

-- Un import ou une saisie ne remplace pas une date MMTE : la date du parc va dans date_arrivee_parc
-- (sauf champ verrouillé par l'administrateur).
create or replace function public.stock_vehicles_garde_mmte()
returns trigger language plpgsql as $$
begin
  if old.date_arrivee_src = 'mmte' and new.date_arrivee is distinct from old.date_arrivee
     and coalesce(current_setting('stock.mmte_dates', true), '') <> 'on'
     and not ('date_arrivee' = any(coalesce(new.locked_fields, '{}'))) then
    new.date_arrivee_parc := coalesce(new.date_arrivee, old.date_arrivee_parc);
    new.date_arrivee := old.date_arrivee;
  end if;
  if old.date_arrivee_src = 'mmte' and 'date_arrivee' = any(coalesce(new.locked_fields, '{}')) and new.date_arrivee is distinct from old.date_arrivee then
    new.date_arrivee_src := 'parc';
  end if;
  return new;
end $$;
drop trigger if exists vehicles_garde_mmte on public.vehicles;
create trigger vehicles_garde_mmte before update of date_arrivee on public.vehicles for each row execute function public.stock_vehicles_garde_mmte();

-- (044) la copie de la page Châssis recale les dates (stock_mmte_chassis_upsert appelle stock_mmte_dates_chassis)
-- (045) v_stays expose date_arrivee_src et date_arrivee_parc
