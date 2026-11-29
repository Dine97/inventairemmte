-- 6.26 : part des véhicules présents ayant une fiche MMTE / GUCE
create or replace function public.stock_sync_couverture()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'presents', count(*),
    'mmte', count(*) filter (where sc.mmte_at is not null),
    'mmte_trouve', count(*) filter (where sc.mmte_etat = 'trouve'),
    'guce', count(*) filter (where sc.guce_at is not null),
    'mmte_30j', count(*) filter (where sc.mmte_at > now() - interval '30 days'))
  from vehicles v left join sync_chassis sc on sc.chassis = v.chassis
  where v.deleted_at is null and v.current_parc_id is not null;
$$;
revoke all on function public.stock_sync_couverture() from public, anon, authenticated;
grant execute on function public.stock_sync_couverture() to service_role;
