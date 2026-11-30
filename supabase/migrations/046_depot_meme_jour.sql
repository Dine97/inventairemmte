-- 6.36.1 : dépôt calculé (véhicules sans date MMTE, « à confirmer ») = même jour l'année suivante, comme MMTE
create or replace function public.stock_depot_calc(d date, n int)
returns date language sql immutable as $$
  select case when d is null then null when n = 365 then (d + interval '1 year')::date else d + n end
$$;
-- toutes les fonctions qui calculaient « date_arrivee + p_duree » passent par stock_depot_calc
do $$
declare r record; def text;
begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ~ 'date_arrivee \+ p_duree' loop
    def := pg_get_functiondef(r.oid);
    def := regexp_replace(def, '(\w+\.)?date_arrivee \+ p_duree', 'stock_depot_calc(\1date_arrivee, p_duree)', 'g');
    def := replace(def, 'coalesce(nullif(v.data->''mmte''->>''date_arrivee'', '''')::date, v.date_arrivee) as arr', 'v.date_arrivee as arr');
    execute def;
  end loop;
end $$;
