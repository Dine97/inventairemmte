-- 6.52 : l'outil statue d'après MMTE et le GUCE (dernier statut), déclarations S / C / G, « Sortis d'un parc », source et date partout.

-- date « jj/mm/aaaa » → date
create or replace function public.stock_dmy(t text) returns date language sql immutable as $$
  select case when t ~ '^\d{2}/\d{2}/\d{4}' then to_date(substr(t, 1, 10), 'DD/MM/YYYY') end;
$$;

-- dernier enregistrement GUCE (le plus récent mouvement) : statut, relâche, manifeste, dernier mouvement, sortie du port, réception
create or replace function public.stock_guce_dernier(p_guce jsonb) returns jsonb language sql immutable as $$
  with u as (
    select x, (select max(to_char(stock_dmy(h->>'date'), 'YYYYMMDD') || coalesce(h->>'heure', '')) from jsonb_array_elements(coalesce(x->'historique', '[]')) h) cle
    from jsonb_array_elements(case when coalesce(p_guce->>'etat', '') = 'trouve' then coalesce(p_guce->'unites', '[]') else '[]' end) x
    order by 2 desc nulls last limit 1)
  select case when u.x is null then null else jsonb_strip_nulls(jsonb_build_object(
    'statut', u.x->'liste'->>'Statut', 'relache', nullif(u.x->'liste'->>'Type de relâche', ''), 'manifeste', u.x->'liste'->>'ID Voyage',
    'manutentionnaire', coalesce(u.x->'unite'->>'Manutentionnaire', u.x->'liste'->>'Manutentionnaire'),
    'dernier', (select jsonb_build_object('type', h->>'type', 'date', stock_dmy(h->>'date'), 'heure', h->>'heure') from jsonb_array_elements(coalesce(u.x->'historique', '[]')) h
                order by stock_dmy(h->>'date') desc nulls last, h->>'heure' desc nulls last limit 1),
    'enleve_le', (select min(stock_dmy(h->>'date')) from jsonb_array_elements(coalesce(u.x->'historique', '[]')) h where h->>'type' in ('Enlevé', 'Sortie')),
    'recu_le', (select min(stock_dmy(h->>'date')) from jsonb_array_elements(coalesce(u.x->'historique', '[]')) h where h->>'type' in ('Réceptionné', 'Entrée')),
    'decharge_le', (select min(stock_dmy(h->>'date')) from jsonb_array_elements(coalesce(u.x->'historique', '[]')) h where h->>'type' in ('Déchargé', 'Déchargement')))) end
  from (select 1) d left join u on true;
$$;

-- déclaration MMTE : « Déclaration S30373 liquidée et payée reçue le … par … » ; S = transit, C = consommation, G = consommation (véhicule en dépôt)
create or replace function public.stock_mmte_declaration(p_mmte jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object('numero', m[1], 'date', stock_fr_texte_date(x), 'par', nullif(trim((regexp_match(x, '\spar\s+(.+?)\s*\.?\s*$'))[1]), ''),
    'regime', case upper(left(m[1], 1)) when 'S' then 'Sortie en transit' when 'C' then 'Sortie en consommation' when 'G' then 'Sortie en consommation (véhicule en dépôt)' else 'régime non reconnu' end))
  from jsonb_array_elements(coalesce(p_mmte->'historique', '[]')) h, jsonb_array_elements_text(coalesce(h->'details', '[]')) x,
       lateral regexp_match(x, 'D[ée]claration\s+([A-Za-z]+[0-9]+)') m
  where h->>'etape' ilike 'DECLARATION%' and coalesce((h->>'existe')::boolean, false) and m is not null
  order by stock_fr_texte_date(x) desc nulls last limit 1;
$$;

-- dernière étape MMTE (la plus récente datée)
create or replace function public.stock_mmte_derniere(p_mmte jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object('etape', h->>'etape', 'date', stock_fr_texte_date(x), 'par', nullif(trim((regexp_match(x, '\spar\s+(.+?)\s*\.?\s*$'))[1]), '')))
  from jsonb_array_elements(coalesce(p_mmte->'historique', '[]')) h, jsonb_array_elements_text(coalesce(h->'details', '[]')) x0, regexp_split_to_table(x0, '\s*(?=Ce V[ée]hicule|D[ée]claration )') x
  where coalesce((h->>'existe')::boolean, false) and x !~* 'annulation' and stock_fr_texte_date(x) is not null
  order by stock_fr_texte_date(x) desc limit 1;
$$;
