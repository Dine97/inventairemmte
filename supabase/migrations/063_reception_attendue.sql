-- 6.53 (appliquée en base) : réceptions attendues après enlèvement du PTU
alter table ptu_etats add column if not exists destination text, add column if not exists demande_num text;
-- stock_mmte_demande(mmte) : dernière demande de transfert MMTE (date, n°, de, vers) ; stock_mmte_enl_ptu(mmte) : constat d'enlèvement manutentionnaire (date, heure, par)
-- stock_ptu_resoudre : vraie date de demande (MMTE, et non la date de lecture du CVQ), parc de destination et n° de demande dans ptu_etats
-- stock_ptu_vehicules : colonnes destination, demande_num
-- stock_alertes : liste « reception_attendue » (fiches MMTE lues : constat d'enlèvement PTU + demande de transfert, aucun constat de réception
--   ni d'enlèvement exploitant ; preuve d'arrivée par le fichier du parc ou le registre MMTE). Délai d'alerte (paramètre alerte_reception, 2 j) appliqué par le serveur.
