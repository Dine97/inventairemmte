-- 6.47 : le serveur des stocks (rôle service_role) peut aller jusqu'à 2 minutes par requête (import d'un gros fichier) ;
-- les autres rôles gardent leurs limites (anon 3 s, authenticated 8 s).
alter role service_role set statement_timeout = '120s';
notify pgrst, 'reload config';
