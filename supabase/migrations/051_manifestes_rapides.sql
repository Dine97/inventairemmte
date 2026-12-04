-- 6.44.3 : page Manifestes plus rapide — n° de manifeste MMTE gardé dans une colonne calculée de sync_chassis (mmte_manifeste),
-- comptage des châssis MMTE par manifeste groupé (au lieu d'une sous-requête par manifeste). Voir stock_manifests_mmte (appliquée telle quelle en base).
alter table public.sync_chassis add column if not exists mmte_manifeste text generated always as (nullif(mmte->'liste'->>'MANIFESTE', '')) stored;
