-- 6.25 : les mouvements créés par le CVQ de MMTE ont leur propre source
alter table public.stock_moves drop constraint if exists stock_moves_source_check;
alter table public.stock_moves add constraint stock_moves_source_check check (source = any (array['saisie', 'fichier', 'cvq']));
