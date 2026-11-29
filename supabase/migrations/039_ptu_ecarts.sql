-- 6.29 : liste des véhicules en écart (manifestés, non vus à quai) de chaque manifeste du CVQ
alter table public.ptu_manifestes add column if not exists ecarts jsonb;
create or replace function public.stock_ptu_ecarts_save(p_manifeste bigint, p_ecarts jsonb)
returns void language sql security definer set search_path = public as $$
  update ptu_manifestes set ecarts = coalesce(p_ecarts, '[]'::jsonb) where id = p_manifeste;
$$;
-- véhicules en écart, avec leur situation dans nos stocks
create or replace function public.stock_ptu_ecarts(p_manifeste bigint, p_ptu bigint)
returns table(manifeste_id bigint, numero_manifeste text, navire text, ptu text, chassis text, bl text, besc text, enreg text, vehicle_id bigint, parc text, marque text, modele text, annee text)
language sql stable security definer set search_path = public as $$
  select m.id, m.numero, m.navire, p.name, e->>'chassis', e->>'bl', e->>'besc', e->>'enreg', v.id, cp.name, v.marque, v.modele, v.annee
  from ptu_manifestes m join parcs p on p.id = m.ptu_id
  cross join lateral jsonb_array_elements(coalesce(m.ecarts, '[]'::jsonb)) e
  left join vehicles v on v.chassis = upper(regexp_replace(e->>'chassis', '[\s\-\./_*]', '', 'g')) and v.deleted_at is null
  left join parcs cp on cp.id = v.current_parc_id
  where m.cancelled_at is null and (p_manifeste is null or m.id = p_manifeste) and (p_ptu is null or m.ptu_id = p_ptu)
  order by m.date_arrivee desc, m.numero, e->>'chassis';
$$;
revoke all on function public.stock_ptu_ecarts_save(bigint, jsonb), public.stock_ptu_ecarts(bigint, bigint) from public, anon, authenticated;
grant execute on function public.stock_ptu_ecarts_save(bigint, jsonb), public.stock_ptu_ecarts(bigint, bigint) to service_role;
