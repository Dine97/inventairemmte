-- 6.26 : mise en file des seuls châssis sans fiche récente (imports, CVQ)
create or replace function public.sync_enqueue_new(p_chassis text[], p_reason text, p_prio int, p_by text)
returns int language sql security definer set search_path = public as $$
  select sync_enqueue(array(
    select c from (select distinct upper(regexp_replace(x, '[\s\-\./_*]', '', 'g')) c from unnest(p_chassis) x) z
    where not exists (select 1 from sync_chassis sc where sc.chassis = z.c and sc.mmte_at > now() - interval '30 days' and (sc.guce_at is not null))
  ), p_reason, p_prio, p_by, true, true);
$$;
revoke all on function public.sync_enqueue_new(text[], text, int, text) from public, anon, authenticated;
grant execute on function public.sync_enqueue_new(text[], text, int, text) to service_role;
