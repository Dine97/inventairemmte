-- 6.55 (appliquée en base) : fichiers d'origine des imports, conservés pour être rouverts (lecture réservée aux administrateurs)
insert into storage.buckets (id, name, public) values ('imports', 'imports', false) on conflict (id) do nothing;
alter table imports add column if not exists files jsonb not null default '[]';
create or replace function stock_import_add_file(p_id bigint, p_file jsonb) returns void
language sql security definer set search_path to 'public' as $$
  update imports set files = coalesce(files, '[]'::jsonb) || jsonb_build_array(p_file) where id = p_id;
$$;
