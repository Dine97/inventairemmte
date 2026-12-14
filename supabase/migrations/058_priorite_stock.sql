-- 6.51 : priorité de lecture — notre stock présent d'abord.
-- stock_enqueue_selon_stock(chassis[], reason, by) : priorité 3 pour les véhicules présents dans nos stocks, 8 pour les autres ;
-- stock_mmte_registre_copie l'utilise pour les entrées / sorties de registre (au lieu de tout mettre en priorité 3).
-- Remise en ordre ponctuelle de la file le 14/12/2026 : 7 090 éléments hors stock passés en priorité 8, 17 557 véhicules présents jamais lus
-- remontés en priorité 3, 6 178 véhicules présents jamais lus ajoutés (motif « rattrapage », priorité 3).
create or replace function public.stock_enqueue_selon_stock(p_chassis text[], p_reason text, p_by text)
returns int language sql security definer set search_path = public as $$
  select coalesce(sync_enqueue(array(select c from unnest(p_chassis) c where exists (select 1 from vehicles v where v.chassis = c and v.deleted_at is null and v.current_parc_id is not null)), p_reason, 3, p_by, true, true), 0)
       + coalesce(sync_enqueue(array(select c from unnest(p_chassis) c where not exists (select 1 from vehicles v where v.chassis = c and v.deleted_at is null and v.current_parc_id is not null)), p_reason, 8, p_by, true, true), 0);
$$;
