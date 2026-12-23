# Inventaire MMTE — Bénin Control

Application d'inventaire physique des parcs, avec base de données partagée
en temps réel (Firestore), authentification (Firebase Auth), validation des
comptes agents, traçabilité complète, et configuration à distance.

Contenu du dossier :
```
index.html
manifest.json
service-worker.js
firestore.rules
icons/icon-192.png
icons/icon-512.png
```

---

## ⚠️ Mise en route Firestore (obligatoire)

### 1. Activer Firestore
Console Firebase → **Firestore Database** → **Créer une base de données**
→ choisir une région (ex. `eur3`) → **Mode production**.

### 2. Publier les règles de sécurité
Console Firebase → **Firestore Database → Règles**. Remplacer le contenu
par celui du fichier `firestore.rules` fourni, puis **Publier**.

### 3. Authentication
1. **Authentication → Sign-in method** : activer **E-mail/Mot de passe**
   et **Anonyme**.
2. **Authentication → Settings → Authorized domains** : ajouter l'adresse
   où l'application est hébergée (ex. `inventairemmte.benincontrol.com`).

---

## Import de la liste MMTE — format CSV enrichi

Au démarrage d'un nouvel inventaire, l'application reconnaît automatiquement
un export CSV/Excel MMTE et utilise ces libellés français :

| Colonne du fichier | Libellé affiché |
|---|---|
| chassis | Châssis |
| description | Véhicule (nom affiché sous le châssis) |
| atp | Manifeste |
| registred_at | Date d'enregistrement du manifeste (JJ/MM/AAAA) |
| ship_name | Navire |
| company_number | Manutentionnaire |
| weight | Poids du véhicule |
| bl | BL |
| entry_date | Date d'entrée (JJ/MM/AAAA) |
| expirated_at | Date d'entrée en dépôt (JJ/MM/AAAA) |
| type | Type (dans « Autres informations ») |

Colonnes ignorées : source, id, vaf, state, importateur, constatable_id,
constat_CEN_id, num_colis2, extension_id, extension_state, jours_restant.

**Jours restants** : la colonne d'origine n'est plus utilisée. Le nombre est
recalculé à chaque consultation à partir de la date d'entrée en dépôt :
rouge « Dépassé de X j » si la date est passée, sinon « X j restants »
(orange à 15 jours ou moins, vert au-delà).

- Un fichier sans ces colonnes (simple liste de châssis) continue de
  fonctionner, sans ces informations enrichies.

---

## Fonctionnement

- **Rejoindre un inventaire en cours** : liste en direct des inventaires
  actifs, aucune liste à recharger.
- **Démarrer un nouvel inventaire** : réservé aux agents/admin.
- **Inventaire clôturé pour le même parc/date** : l'application propose de
  le rouvrir tel quel, ou de le remplacer entièrement par la liste qu'on
  vient de charger (cas d'un mauvais fichier associé au départ).
- **Agents ayant participé** : listés automatiquement dans le récapitulatif
  et les exports, à partir des pointages effectués.
- **Fiche de clôture téléchargeable** : depuis le récapitulatif, génère un
  document imprimable avec les deux logos, le parc, la date, les agents
  ayant participé, les chiffres clés, et un espace de signature pour
  Bénin Control, la Douane et le parc inventorié.
- **Suppressions tracées** : jamais définitives, marquées avec auteur et
  horodatage.
- **Configuration à distance** (parcs, code invité, e-mails admin) :
  modifiable depuis le panneau admin de l'application, sans redéploiement.

---

## Condition indispensable : HTTPS

Sans HTTPS, ni l'authentification, ni Firestore, ni l'installation sur
tablette ne fonctionneront.

---

## Mise à jour de l'application

Depuis la version 6.3.0, `index.html`, `lib/stock.js` et `lib/app.css` sont **générés** : on ne les modifie pas à la main.

| Source | Contenu |
|---|---|
| `src/index.template.html` | page HTML (en-tête, bibliothèques) |
| `src/inventaire.js` | application Inventaire MMTE (JavaScript lisible) |
| `stock-src/` | module « Suivi des stocks » (voir `stock-src/LISEZMOI.md`) |
| `tests/` | tests de la lecture des fichiers Excel (données fictives) |

1. Modifier les sources, augmenter `APP_VERSION` dans `src/inventaire.js` et, dans `service-worker.js`,
   `CACHE_NAME` et les deux lignes `lib/app.css?v=…` / `lib/stock.js?v=…`.
2. `npm ci` (une fois), puis `npm test` et `node build.mjs`.
3. Valider et pousser : GitHub Actions relance les tests et vérifie que les fichiers publiés correspondent aux sources.

Les bibliothèques (React 18.3.1, Firebase 10.14.1) sont dans `lib/` avec leur version dans le nom ;
seule la bibliothèque Excel (SheetJS 0.20.1) reste chargée depuis son site officiel, puis gardée sur l'appareil.

---

## Module « Suivi des stocks » (version 6.0.0)

Après la connexion, l'application salue l'utilisateur et lui propose d'ouvrir
**Inventaire MMTE** ou **Suivi des stocks**. Le menu latéral permet ensuite de
passer de l'une à l'autre sans se reconnecter (les invités vont directement à
l'inventaire).

- **Mêmes comptes** : la connexion Firebase d'INVENTAIRE MMTE est réutilisée.
  Agents approuvés et administrateurs y ont accès ; seuls les administrateurs
  annulent un import, valident une justification et modifient ou suppriment
  véhicules, mouvements, parcs et paramètres.
- **Mêmes parcs** : la liste des parcs de l'inventaire est reprise automatiquement.
- **Données** : projet Supabase `stock-mmte` (région Paris). Le navigateur
  n'accède jamais directement à la base : tout passe par la fonction sécurisée
  `stock-api`, qui vérifie le jeton Firebase de l'utilisateur.
- **Aucune configuration supplémentaire** n'est nécessaire dans Firebase.

Fonctions : tableau de bord par parc, import hebdomadaire de tous formats Excel
(détection des colonnes, modèle mémorisé par parc), calcul des entrées / sorties /
transferts par comparaison avec l'import précédent, statut dépôt calculé à
365 jours de la date d'arrivée du navire (paramétrable), stock à une date,
recherche avancée et fiche historique de chaque châssis, justification facultative
des sorties avec pièces jointes, exports Excel et PDF, journal d'audit et corbeille.

### Version 6.1.0 — compléments du suivi des stocks

- **Rapport hebdomadaire** consolidé (tous les parcs) en PDF et Excel, avec les anomalies en cours.
- **Graphiques d'évolution** (stock, entrées, sorties par semaine) : total et par parc.
- **Contrôle inventaire** (dans la vue d'un parc) : stock déclaré par le parc ↔ châssis scannés dans INVENTAIRE MMTE.
- **Centre des anomalies** : présents dans deux parcs, fautes de frappe probables (fusion en un clic, la faute est
  ensuite corrigée automatiquement), réapparitions, sans date, châssis atypiques, écarts avec MMTE.
- **Contrôle avec MMTE** : import d'un export MMTE (ou de la liste MMTE d'un inventaire) ; la date de dépôt MMTE
  peut devenir la référence (Administration › Paramètres).
- **Fichiers en retard acceptés** et **annulation / réactivation de n'importe quel import** : l'historique du parc est
  recalculé à partir des instantanés de chaque fichier, les justificatifs sont conservés.
- **Champs verrouillés** : une correction faite à la main n'est plus écrasée par les imports suivants.
- **Accès par utilisateur** : agent MMTE, consultation seule ou aucun accès.
- **Filtres de recherche enregistrés** (personnels ou partagés), **rappel du lundi** des fichiers non reçus,
  **sauvegarde complète** en Excel (Administration › Sauvegarde).
- **Maintien en éveil** du projet Supabase gratuit par une tâche GitHub (`.github/workflows/supabase-keepalive.yml`).
- Sources versionnées : `stock-src/` (interface), `supabase/` (base et API). Voir `stock-src/LISEZMOI.md`.

### Version 6.2.0

- **Inventaire à partir du stock du parc** : au démarrage d'un inventaire, bouton « Stock du parc » qui charge le dernier
  stock importé dans le suivi des stocks ; option de fusion avec la liste MMTE (étiquette « MMTE + stock du parc »,
  « MMTE seulement », « Stock du parc seulement »).
- **Dates d'entrée** reprises du fichier du parc (date de transfert, sinon date d'arrivée) lorsqu'elles tombent entre
  deux imports ; les sorties restent datées à l'import où le véhicule n'apparaît plus (« constatée »).
- **Export du stock à une date** : tous les parcs ou un parc, tout le stock / disponibles / bientôt en dépôt / dépôt /
  sans date, en Excel ou PDF.
- **Comptes et accès** (Panneau admin › Comptes) : création de compte par l'administrateur, choix par agent de l'accès à
  Inventaire MMTE et au Suivi des stocks (agent, consultation, aucun) ; l'écran de choix n'affiche que les applications
  autorisées.

### Version 6.3.0 — performance et fiabilité

- **Base de données** : un import n'enregistre plus que les lignes qui ont changé (la liste des châssis présents est gardée à part) ; calculs d'import, d'annulation et de reconstruction faits en une seule passe ; nouveaux index ; résumé hebdomadaire précalculé pour les graphiques (`supabase/migrations/006_performance.sql`).
- **Vitesse** : styles générés une fois pour toutes (plus de Tailwind en ligne), bibliothèques hébergées avec l'application et servies depuis l'appareil, module stock chargé à la demande (préchargé dès l'écran de choix), appels à l'API sans requête préalable (le jeton voyage dans le corps), dernier tableau de bord affiché immédiatement puis actualisé.
- **Fiabilité** : les erreurs survenues sur les appareils sont envoyées au serveur et consultables dans *Administration stock → Erreurs récentes* ; sources de l'inventaire lisibles dans `src/`, construction unique (`build.mjs`), tests automatiques et vérification GitHub Actions à chaque envoi.

### Version 6.4.0 — import groupé du lundi

- Nouvel écran *Import groupé du lundi* : on dépose d'un coup tous les fichiers reçus des parcs, avec une seule date de stock.
- Le parc de chaque fichier est reconnu par le nom du fichier (même abrégé, ex. « Stock_ZF »), sinon par la forme de son tableau déjà connue ; sinon on le choisit dans la liste. Une fois importé, la forme du tableau est mémorisée pour les semaines suivantes.
- Pour chaque fichier : véhicules, entrées, sorties, points à vérifier, fichier en retard ou en double ; puis import de tous les fichiers prêts à la suite, avec relance des échecs et liste des parcs sans fichier cette semaine.

### Version 6.5.0 — entrées et sorties saisies

- Nouvel écran *Saisir entrées / sorties* (et bouton « Saisie manuelle » sur chaque parc) : une par une (saisie ou scan du châssis) ou par fichier Excel / liste collée.
- Aperçu avant enregistrement (présent, absent du parc, déjà présent, dans un autre parc → transfert, véhicule inconnu) ; justification facultative des sorties (type, n° et date de déclaration).
- Les saisies sont rejouées avec les imports dans l'ordre des dates (migration `008_mouvements_saisis.sql`) : un fichier en retard ou une annulation ne les perd pas ; une saisie antérieure au dernier import recalcule l'historique du parc.
- Onglet *Saisies enregistrées* : consultation, export Excel, annulation d'une saisie ou d'un lot (un agent annule ses propres saisies, l'administrateur toutes), rétablissement par l'administrateur.

### Version 6.6.0 — revue des anomalies avant import

- Étape *2. Points à vérifier* dans l'import (et dans l'import groupé, fichier par fichier) : chaque point est **corrigé** ou **accepté tel quel** avant que la validation soit possible ; « Tout accepter tel quel » en un clic.
- Châssis atypiques (seulement les nouveaux véhicules dès le 2e import) : correction ligne par ligne, exclusion, et mémorisation de la correction pour les fichiers suivants.
- Véhicules sans date d'arrivée : indiquer la colonne, reprendre la date de transfert, une même date pour tous, ou date par véhicule.
- Nouveau contrôle : dates postérieures à la date du stock (correction, effacement ou acceptation).
- Lignes sans châssis lisible : saisie du châssis pour les ajouter ; doublons et total annoncé : acceptation.
- Les décisions (qui, quoi) sont enregistrées avec l'import et visibles dans l'historique des imports.

### Version 6.7.0 — mise en service, recherche par liste, navires

- **Import groupé, une date par fichier** : la date du stock est lue dans le nom du fichier (« 261101 », « 02-11-2026 », « 2026_10_26 »…) ou dans son en-tête, modifiable ; plusieurs semaines d'un même parc acceptées et importées dans l'ordre chronologique (reprise de l'historique).
- **Mise en service** (administrateur) : parcs importés ou non (premier et dernier fichier, nombre d'imports), agents connectés ou non, liste des parcs à relancer.
- **Fichier probablement incomplet** : point à décider si le fichier compte moins de 70 % du stock actuel du parc.
- **Inventaire** : messages d'erreur précis (cause réelle) au lieu de « Erreur de connexion », erreurs transmises au journal.
- **Recherche par liste** : liste de châssis collée ou fichier Excel ; parc, situation, date de dépôt, dernière sortie ; numéros incomplets (fin du châssis) et corrections mémorisées reconnus ; suggestion pour les fautes de frappe ; export Excel (migration `009`).
- **Vue par manifeste** (6.7.1, remplace la vue par navire : un navire peut revenir plusieurs fois, le manifeste est unique) : véhicules en parc par manifeste (navire, parcs, arrivée, premier dépôt, dépôts, BL), détail et export.
- **Pointage continu à la caméra** (6.8.0) : trois modes dans la caméra de l'inventaire (« Un par un », « Continu automatique », « Continu avec confirmation »), bip et vibration en option, compteur de série, dernières lectures annulables, « Terminer la série ». Le mode choisi est mémorisé sur l'appareil.
- **Modèle de fichier pour les parcs** (6.7.2) : `modeles/MODELE_STOCK_PARC_MMTE.xlsx` (onglets STOCK, SORTIES facultatif, MODE D'EMPLOI). L'import reconnaît le parc et la date du stock dans les cases « PARC : » et « DATE DU STOCK : », même si le fichier est mal nommé.
- **Couverture hebdomadaire** (6.9.0) : parcs à jour / en retard / absents / jamais reçus pour la semaine du lundi au vendredi (un fichier compte s'il est daté du vendredi précédent au vendredi de la semaine), évolution sur 8 semaines, contact de chaque parc, relances préparées pour Outlook (1re relance ou relance ferme) et notées dans l'historique, export Excel. Modèles à joindre dans `modeles/`.
- **Gros fichiers** (6.9.0) : lecture des fichiers Excel en arrière-plan (`lib/stock-worker.js`, Web Worker) avec barre d'avancement ; l'écran ne se fige plus. Import d'un parc de 15 000 véhicules : 40 s → 8 s (migration 010, statistiques mises à jour avant le calcul).
- **Mouvements par semaine et transferts** (6.10.0) : semaines du lundi au dimanche ; un fichier daté d'un lundi décrit la semaine précédente. Écran « Mouvements par semaine » (stock début, entrées, sorties, transferts reçus/envoyés, stock fin, contrôle du calcul, détail des châssis, Excel détaillé), sélecteur de semaine dans « Entrées et sorties », onglets « Par semaine » et « Transferts » dans la fiche parc, écran « Transferts parc à parc » (liste, double présence, flux entre parcs, transferts à confirmer). Un transfert compte dans la semaine de départ pour les deux parcs ; reconnu automatiquement jusqu'à 14 jours entre sortie et entrée (migrations 012 et 013).
- **Nom** (6.10.1) : le module s'appelle désormais « Suivi des stocks MAD ROULANTS ».
- **Photo** (6.10.2) : photo d'un parc retouchée (`lib/img/`) sur la carte de l'écran de choix, en bandeau du tableau de bord, sur la page de connexion. Pas de photo dans les rapports (6.10.3).
- **À régulariser** (6.11.0) : onglet de chaque parc regroupant dépôt dépassé, double présence, transferts à confirmer, véhicules revenus après sortie, fautes de frappe probables, dates d'arrivée manquantes et châssis atypiques (migration 014, lecture seule).
- **Vocabulaire et extraction** (6.12.0) : Stock total / En délai légal / Bientôt en dépôt / En dépôt (« En dépôt depuis N j ») ; les dépôts ne figurent plus dans « À régulariser » (migration 015) ; bouton « Extraction des données » (parc, tous ou sélection ; à une date ou sur une période ; stock, entrées, sorties, transferts, passés en dépôt ; Excel multi-onglets ou PDF).
- **Carte d'identité des parcs, agréments, PTU, suivis, paramètres** (6.13.0, migration 016) : onglet « Identité » de chaque parc (chef de parc et chef trafic avec appel / WhatsApp, zone Sèkandji / MIVVO / RITIS, adresse, position GPS fixée sur place, photo de façade, agrément avec document et historique, rapports d'inventaire joints ; modifiable par l'administrateur seulement) ; écran « Agréments des parcs » (Valide / Expire bientôt / Expiré / Manquant, filtres, export, alerte 30 j réglable) ; parcs tampon uniques RTB et Bénin Manutentions (stock par import de manifeste, sortie automatique dès l'arrivée en parc, enlèvement direct, vue par manifeste, stock compté à part) ; bouton « Suivre » et « Mes suivis » avec alertes ; décodage du VIN pour information et rubrique « Incohérence VIN » dans À régulariser ; Administration → Paramètres : délais, listes, fonctions affichées, droits, textes des mails.
- **Parc de divers** (6.13.1, migration 017) : nouveau type de parc (ne vend pas, ramène des véhicules sur commande) ; envoie ses états de stock comme un parc de vente, transferts avec les parcs de vente reconnus dans les deux sens ; étiquette sur la fiche, le tableau de bord et l'écran des agréments.
- **Identité des PTU** (6.13.2) : la fiche d'un PTU présente un « Chargé des transferts » (nom, téléphone, appel, WhatsApp) au lieu du chef de parc et du chef trafic ; il est enregistré dans les champs du chef de parc.
- **Cautions bancaires** (6.14.0, migration 018) : « Agrément » devient « Caution bancaire » partout (caution douanière d'un an au profit de la DGDDI ; prise d'effet, échéance, n° de caution, acte joint ; même fonctionnement et mêmes alertes) ; les 43 cautions de la liste 2026 sont chargées ; bouton « Joindre des actes en lot » qui reconnaît le parc d'après le nom de chaque PDF.
- **Localisation des parcs** (6.14.1) : en plus de « Fixer la position ici », « Choisir sur la carte » (vue satellite ou plan, repère déplaçable ; Leaflet 1.9.4 dans lib/leaflet) et « Coller l'emplacement » (coordonnées décimales ou degrés-minutes-secondes, liens Google Maps ou OpenStreetMap complets).
- **Entrées, sorties et PDF** (6.15.0, migration 019) : chaque feuille ou tableau est classé Stock / Entrées / Sorties (titre, nom de la feuille, colonnes, nom du fichier ; modifiable) ; plusieurs fichiers d'un même parc et d'une même date sont réunis en un seul import (import simple et import groupé) ; entrées et sorties sans état de stock enregistrées comme saisies ; les mouvements déclarés sont gardés avec l'import (imports.declared.mouvements) et appliqués à chaque recalcul par stock_apply_declared : date réelle, sortie justifiée « déclarée par le parc » si n° de déclaration, allers-retours enregistrés ; contradictions dans « À régulariser » ; lecture des PDF (pdf.js 3.11.174 dans lib/pdfjs, colonnes recalées sur l'en-tête, un tableau par section).
- **Décodage du VIN enrichi** (6.15.1) : la fiche véhicule interroge la base gratuite de la NHTSA (vpic.nhtsa.dot.gov, DecodeVinValues) depuis le navigateur — marque, modèle, année, type, carrosserie, moteur, usine, constructeur — réponse gardée sur l'appareil ; décodage local si la base ne répond pas ; information seulement.
- **Châssis absent du stock** (6.15.2) : une recherche de châssis sans correspondance exacte affiche « Non trouvé dans le stock » et décode quand même le numéro (base NHTSA, sinon décodage local) ; idem à l'ouverture d'une fiche d'un châssis inconnu.
- **Encadré du châssis** (6.15.3) : résumé sur deux lignes (marque, modèle, année, type, carrosserie ; énergie, cylindrée, transmission, pays, clé de contrôle) et pastilles seulement en cas d'écart ; « Fiche technique complète » au clic (identification, moteur et transmission, poids et sécurité, fabrication), copie du châssis et impression ; réponse NHTSA complète gardée sur l'appareil.
- **Recherche technique** (6.16.0) : écran à part (bouton dans la Recherche avancée et entrée du menu) pour chercher par pays de fabrication, marque et modèle d'après le châssis, année-modèle, type, carrosserie, énergie, cylindrée, cylindres, puissance, transmission, parc, statut, séjour et écart avec le parc ; synthèse (énergies, puissance et année moyennes, répartitions), export Excel / PDF, filtres enregistrés propres. Les caractéristiques sont décodées côté serveur (NHTSA, lots de 50) dans la table `vehicle_specs`, à part du stock : après chaque import, à l'ouverture de l'écran et chaque nuit (migration 020).
- **Filtre « Moteur »** (6.16.1) : choix d'une ou plusieurs cylindrées (1,5 L, 2,0 L…) parmi celles présentes dans le stock décodé, avec le nombre de véhicules pour chacune ; répartition « Par moteur » dans la synthèse (migration 021).
- **Filtre « Modèle »** (6.16.2) : liste à cocher des modèles d'après le châssis, limitée aux marques choisies (tous les modèles si aucune marque), avec effectifs et recherche dans la liste (migration 022).
- **Revue de l'import** (6.18.0) : pour chaque point à vérifier, **Garder tel quel**, **Corriger** (correction proposée par l'outil, modifiable ligne par ligne) ou **Refuser** ; propositions marquées SÛR ou PROBABLE et bouton « Appliquer les corrections sûres ». Châssis atypiques : véhicule déjà connu à 1 ou 2 caractères près, lettres O/I/Q, numéro sans valeur à refuser, engin court à garder. Dates manquantes : date déjà connue, sinon date du même navire, sinon date de transfert. Dates futures : jour et mois inversés, erreur d'année. Fautes de frappe entrée ↔ sortie, doublons (ligne à garder), véhicules sortis qui réapparaissent. Fichier incomplet : refuser (message prêt pour le parc), importer sans compter les absents comme sortis, ou garder tel quel (migration 024).
- **Contrôle avec MMTE** (6.19.0) : lecture du fichier dans un processus à part (l'écran ne se fige plus, barre de progression) ; choix d'un ou plusieurs parcs ou « l'export couvre tous les parcs » ; alerte si aucune date de dépôt n'est trouvée, avec choix de la colonne. Résultat en six chiffres (lus, présents des deux côtés, au parc absents de MMTE, sortis selon le parc, inconnus des stocks, écarts de dépôt) et listes détaillées : pour chaque châssis présent au parc mais absent de MMTE, sa situation (dépôt, délai), « jamais vu » ou « disparu » de MMTE, « nouveau » depuis le contrôle précédent. Chaque contrôle est enregistré dans l'**Historique** (consultable, comparé au précédent du même périmètre, retrait par l'administrateur) ; exports Excel / PDF (migration 025, serveur v18).
- **Contrôle avec MMTE, tous les chiffres cliquables** (6.19.1) : « Lus dans MMTE » ouvre la liste complète de l'export avec le statut de chaque châssis (au parc contrôlé, sorti selon le parc, dans un autre parc, inconnu des stocks) et des filtres par statut ; « Présents des deux côtés » ouvre la liste avec arrivée, dépôt MMTE, écart et situation, filtrable (migration 026, liste reprise pour le contrôle TRADER PARK du 27/11).
- **Correctif base du 27/11/2026** : « Mouvements par semaine » et ses listes détaillées dépassaient le délai de réponse (la vue `v_stays_eff` recalculait les paires de transfert pour chaque séjour). Calcul réécrit : plus de 60 s → moins d'une seconde, mêmes résultats (migration 027, aucune modification de l'application).
- **Recherche MMTE / GUCE** (6.20.0) : nouvel écran où l'on colle un ou plusieurs châssis (500 au plus). Pour chacun : situation dans nos stocks, et, grâce à l'extension Chrome « Bénin Control — Recherche MMTE et GUCE » (dossier `extension-chrome`, guide `LISEZMOI.txt`), la fiche et tout l'historique dans MMTE (manifeste, BL, dates d'enregistrement et de dépôt, CVQ, BESC, modèle, poids ; étapes Manifeste, Vu à quai, Demande, Constats, Déclaration) et dans le GUCE (statut, date, voyage, navire, document, manutentionnaire, flux, relâche, ETA/ETD, poids ; toutes les opérations). États : Trouvé, Non trouvé, Non connecté, Page indisponible, Erreur. Export Excel (synthèse + historiques complets) et PDF. L'extension lit seulement, avec les connexions de l'utilisateur ; rien n'est enregistré dans la base.
- **Recherche MMTE / GUCE sans blocage** (6.20.1) : la recherche tourne en arrière-plan — la saisie reste libre, « Ajouter à la recherche » complète la liste en cours, on peut changer d'écran et revenir (résultats conservés, message à la fin). MMTE et GUCE sont interrogés dans deux files indépendantes : le plus rapide n'attend pas l'autre.
- **Extension 1.1.0** : la recherche se fait sans aucune fenêtre (page « offscreen » de l'extension qui interroge directement MMTE — composant Livewire `chassis-table` — et le GUCE, avec les connexions de l'utilisateur). Repli automatique sur l'ancienne méthode (fenêtre réduite) si une plateforme paraît déconnectée dans ce mode.
- **6.20.2 / extension 1.1.1** : la fenêtre de travail éventuelle est refermée dès la fin de chaque recherche (le minuteur de 4 min était perdu quand Chrome met l'extension en veille) ; fenêtre et mode mémorisés pour la session de Chrome ; l'écran indique « Recherche sans fenêtre » ou la plateforme qui utilise encore la fenêtre.
- **6.20.3 / extension 1.2.0** : si le mode sans fenêtre est refusé (connexion non partagée par Chrome), la recherche passe par un onglet MMTE / GUCE déjà ouvert par l'utilisateur (requêtes du même site, page affichée inchangée), puis seulement en dernier recours par la fenêtre réduite. Fonctions de lecture communes dans `extension-chrome/lecture.js`. L'écran affiche le mode de chaque plateforme, la raison de l'échec et « Réessayer sans fenêtre ».
- **Préparer un poste** (6.21.0 / extension 1.3.0) : sur l'écran « Recherche MMTE / GUCE », un assistant en 4 étapes vérifiées automatiquement — navigateur compatible (Chrome ou Edge sur ordinateur), extension installée et à jour (bouton « Télécharger l'extension », servie par l'application dans `extension/recherche-mmte-guce.zip`, produite par `node build.mjs` ; guide pas à pas avec captures `extension/guide-*.png`, version Edge ; bouton « Copier chrome://extensions »), connexion MMTE et connexion GUCE (vérifiées par l'extension, boutons « Ouvrir MMTE » / « Ouvrir le GUCE »). L'extension est détectée sans actualiser la page (pont ajouté aux onglets ouverts à l'installation). Quand tout est prêt, l'assistant se réduit à une ligne « Poste prêt ». Extension trop ancienne : ligne « Mettre à jour l'extension » dans cet écran seulement. Sans extension : boutons « Copier », « MMTE ↗ », « GUCE ↗ » sur chaque ligne. Administrateurs : liste « Postes équipés » (table `stock_postes`, migration 028, actions `poste_report` / `postes_list`, serveur v19).
- **Écran « Parcs »** (6.22.0 / extension 1.4.0) : nouvelle entrée du menu, trois vues — Cartes (regroupées par zone, avec sous-totaux), Tableau (chiffres clés, export Excel/PDF) et Carte (repères Leaflet pour les parcs qui ont leur position GPS, liste des parcs sans position). Couleur d'un parc : rouge si aucun import depuis plus de 14 jours, orange si le fichier de la semaine n'est pas reçu, vert sinon ; la caution n'est qu'une information. Tri (à surveiller d'abord, stock, nom, dernier import, écart avec MMTE), filtres zone / type / nom et puces d'alerte. **Stock des registres MMTE** : l'extension 1.4 lit, en lecture seule et une requête à la fois, la liste des registres (`mmteRegistres`) puis le total « Entrées » de chaque registre (`mmteRegistreTotaux`) ; lecture automatique une fois par jour à l'ouverture de l'écran, ou bouton « Relire les registres MMTE ». Ligne « Registre : N en stock · nos stocks M · écart » sur chaque carte et colonne « Registre MMTE » dans le tableau. Correspondance registre ↔ parc proposée d'après les noms, corrigeable par un administrateur (« Correspondance des registres » ; un choix manuel n'est plus jamais modifié automatiquement). Tables `mmte_registres` et `mmte_registres_hist` (migration 029), actions `mmte_registres`, `mmte_registres_save`, `mmte_totaux_save`, `mmte_registre_link`, `parcsMeta` avec GPS (serveur v20).
- **Onglet « Registre MMTE »** (6.23.0) dans la fiche de chaque parc (hors PTU) : registre MMTE relié au parc (choix si plusieurs), six totaux cliquables (Entrées, En attente d'entrée, En attente de sortie, Sorties, Transférées, À régulariser, bouton « Relire les totaux »), comparaison stock MMTE / fichier du parc / écart, pages de 10 lignes lues à la demande (`mmteRegistrePages`), recherche d'un châssis dans MMTE, colonne « Dans nos stocks » (présent, autre parc, sorti, inconnu ; clic = fiche du véhicule), export Excel / PDF de la page. **« Contrôler avec MMTE » sans fichier** : lecture de tout l'onglet Entrées (barre de progression, bouton Arrêter) puis contrôle habituel `mmte_sync` (dates d'enregistrement et de dépôt, BL, BESC), enregistré dans l'historique de « Contrôle avec MMTE ». Clic sur la ligne MMTE d'une carte de l'écran Parcs = ouverture de cet onglet. Lecture seule dans MMTE ; aucune modification du stock.
- **Fiche véhicule « parc / MMTE »** (6.24.0) : dans la fiche de chaque véhicule et au clic sur un châssis du registre MMTE, bloc « Informations : parc et MMTE » — lecture de la fiche MMTE et du GUCE par l'extension (op `search`), comparaison champ par champ (manifeste, BL, navire (GUCE), date d'arrivée / d'enregistrement, date de dépôt, marque · modèle · année, poids, BESC · CVQ, parc de réception, statut) avec « ✔ », « ≠ » (écart en jours ou années) ou « complété », historique MMTE et statut GUCE. Les informations MMTE sont gardées à côté (`vehicles.data.mmte`, avec la date de lecture et l'historique) ; un champ que le parc n'avait pas donné (manifeste, BL, navire, date d'arrivée) est complété et marqué « MMTE » (`data.mmte_signe`, action `vehicle_mmte_save`, serveur v21) ; la date de dépôt MMTE est notée si elle manquait. Registre : clic sur un total ou sur « Stock selon MMTE » = liste (défilement automatique), « Stock selon le fichier du parc » = onglet Stock, tuile « Dernier contrôle complet » (ouvre le contrôle).
- **PTU alimentés par le CVQ de MMTE** (6.25.0 / extension 1.5.0) : dans « Parcs tampon (PTU) », ligne « CVQ MMTE » — l'extension lit en lecture seule les manifestes du CVQ de l'agrément de chaque PTU (RORO TERMINAL → RTB, SOBEMAP → BENIN MANUTENTIONS ; `mmteCvqManifestes`) puis, pour chaque manifeste nouveau ou dont les chiffres ont changé, les véhicules vus à quai, les demandes soumises et les enlèvements directs (`mmteCvqListe`). Le serveur (`ptu_cvq_save` → `stock_ptu_cvq`, migrations 030 à 032) fait entrer au PTU les véhicules vus à quai (date d'opération CVQ ; marque, modèle, année et destination lus dans la description ; BESC, poids et navire gardés dans `data.cvq`) et sortir ceux qui ont une demande soumise (« Partis en parc ») ou un enlèvement direct. Premier chargement : manifestes des 90 derniers jours (bouton « Charger le CVQ des 90 derniers jours »), puis relecture automatique une fois par jour à l'ouverture de l'écran. Les véhicules sans demande restent au PTU avec l'alerte habituelle. Mouvements ordinaires (source « cvq ») : annulables avec le manifeste.
- **Synchronisation automatique MMTE et GUCE** (6.26.0 / extension 1.6.0) : un poste synchroniseur (désigné par l'administrateur dans l'écran « Synchronisation MMTE / GUCE », clé propre au poste `sync_keys`) lit seul MMTE et le GUCE : toutes les 5 minutes (`chrome.alarms`), synchronisation complète à l'heure 1 (5 h par défaut : CVQ, totaux des registres, file d'attente et rattrapage de 2 000 fiches MMTE par nuit ; le dimanche, contrôle complet de chaque parc avec son registre), rapide à l'heure 2 (14 h), file d'attente entre les deux ; rattrapage si le poste était éteint. Connexion automatique à MMTE et au GUCE avec les identifiants saisis dans les réglages de l'extension (options.html, `chrome.storage.local` du poste uniquement ; formulaire de connexion lu tel quel). Fiches enregistrées par châssis (`sync_chassis`, connu ou non de nos stocks ; champs vides des véhicules complétés et marqués « MMTE »), file d'attente `sync_queue` (recherches priorité 1, imports 5, CVQ 6, rattrapage 9 ; nouveaux châssis mis en file à chaque import et à chaque lecture du CVQ), journal `sync_runs` (migrations 033 à 035, serveur v24 : `sync_key_create`, `sync_run_start/end`, `sync_next`, `sync_report`, `sync_enqueue`, `sync_status`, `chassis_info`). **Recherche** : un châssis complet tapé dans la Recherche avancée affiche « Nos stocks · MMTE · GUCE » sans clic — fiche enregistrée tout de suite (tous appareils), relecture en direct si elle a plus de 12 h et que l'extension est là (résultat enregistré pour tous), sinon demande au poste synchroniseur et mise à jour automatique. Fiche véhicule « parc / MMTE » : même principe. Fichiers Windows (`extension/synchro-windows.zip`) : connexion VPN Cisco automatique (identifiants chiffrés DPAPI, acceptation du message d'accueil), tâches planifiées avec réveil, lancement de Chrome sans fenêtre, réglages d'alimentation. **Vue par manifeste fondée sur MMTE** (migration 036) : manifeste de la fiche MMTE ou du CVQ, navire et date officiels, vus à quai, véhicules au PTU, écart avec le manifeste déclaré par le parc ; « Déclarés par les parcs » reste disponible.
- **Manifestes et tableau de bord MMTE** (6.27.0 / extension 1.7.0) : à chaque synchronisation complète ou rapide, le poste synchroniseur lit les chiffres du tableau de bord MMTE (`mmteDashboard`, `mmte_kpis`) ; chaque semaine, la liste complète des manifestes MMTE — n°, navire, date d'enregistrement (`mmteManifestes`, page trouvée par le menu, `mmte_manifestes`, migration 037, serveur v25). La vue par manifeste prend le navire et la date dans cette liste au-delà des 90 jours du CVQ et signale un manifeste inconnu de MMTE. Tableau de bord de l'outil : la grille des parcs est remplacée par un résumé (parcs suivis, semaine reçue / non reçue / aucun import depuis 14 j, stock selon les registres MMTE, parcs à surveiller, bouton vers l'écran Parcs) et une carte « Tableau de bord MMTE ». Fichiers Windows : « 2-DESINSTALLER » ajouté.
- **Correctif VPN (fichiers Windows, 29/11)** : la connexion Cisco en ligne de commande est arrêtée au bout de 90 s si elle ne répond pas (elle gardait la main sur le VPN : « La fonction de connexion n'est pas disponible »), l'interface Cisco est toujours relancée, et la tâche « BC Synchro - VPN » ne tourne plus qu'à 4 h 40 / 4 h 55 / 13 h 40 / 13 h 55 (plus de passage toutes les 15 minutes, une seule exécution à la fois). Questions réelles de vpncli relevées avec Dine : groupe COLLABORATEUR_BC_PROFIL, identifiant, mot de passe, bannière `accept? [y/n]` ; état en français (« state: Connecté ») désormais reconnu ; état relu jusqu'à 90 s après la connexion.
- **6.27.1** : écran Synchronisation — si l'extension du poste est absente ou antérieure à la 1.6, encadré explicite avec le lien de téléchargement et les étapes (le bouton « Faire de ce poste le poste synchroniseur » n'apparaît qu'avec l'extension 1.6 ou plus) ; nom du poste corrigé. Fichiers Windows : l'interface Cisco est relancée une fois la commande Cisco fermée (jusqu'à 3 essais, dont un par l'Explorateur), sinon une ligne le signale dans `vpn.log`.
- **Extension 1.7.1** : si MMTE est inaccessible au début d'une synchronisation (VPN pas encore connecté), MMTE est réessayé toutes les 5 minutes pendant la file d'attente, le passage est écourté (10 min) pour retenter vite, et la synchronisation de 5 h / 14 h n'est comptée faite que si MMTE a pu être lu (rattrapage dès que le VPN revient).
- **6.28.0** : Parcs tampon (PTU) — manifestes du plus récent au plus ancien ; colonnes « Manifestés » (nombre manifesté selon MMTE), « VAQ » (vus à quai) et « Écart » juste après, lues dans le CVQ (migration 038 : `stock_ptu_manifestes` renvoie `manifeste_mmte`, `vus_a_quai`, `ecart`, `source`, `cvq_at`) ; colonne « Arrivée » renommée « Enregistré le ».
- **6.29.0 / extension 1.8.0** : listes VAQ et Écart des PTU. Clic sur « VAQ » ou « Écart » d'un manifeste (ou onglets dans la fenêtre du manifeste) et chiffres clés « VAQ » et « Écart » cliquables (tous les manifestes affichés), avec filtre et export Excel / PDF. L'écart (véhicules manifestés sans coche CVQ) est lu dans la page Châssis de MMTE en cherchant le numéro du manifeste (`mmteManifesteChassis` : coche verte = vu à quai, croix rouge = non vu à quai) et gardé sur le manifeste (`ptu_manifestes.ecarts`, migration 039, `stock_ptu_ecarts`, action `ptu_ecarts`, serveur v26), avec la situation de chaque châssis dans nos stocks. La fiche MMTE d'un châssis affiche maintenant « CVQ : Non » pour la croix rouge (avant : « Oui » pour toute icône). Le CVQ est lu du manifeste le plus récent au plus ancien.
- **6.29.1 / extension 1.8.1** : manifestes du CVQ sans aucun vu à quai (VAQ 0, souvent les plus récents, ex. SOBEMAP OCEAN NAVIGATOR) désormais repris dans les PTU, avec leur écart ; le service worker de l'extension reste éveillé pendant une synchronisation (Chrome l'arrêtait pendant les longues lectures et la synchronisation restait « en cours » sans avancer) ; chiffres du tableau de bord MMTE lus d'après la vraie page (« Manifestes reçus 1001 Afficher »).
- **6.55.0** : visionneuse de fichiers. Import : bouton « Ouvrir le fichier » avant validation (onglets par feuille, grille comme Excel avec les vrais numéros de ligne, recherche, en-tête reconnu, doublons et lignes non lues colorés, châssis cliquables). Les fichiers d'origine sont désormais conservés à l'enregistrement (import simple et groupé) et se rouvrent depuis l'historique des imports (administrateurs) ; pour les imports antérieurs, les lignes reconnues. Exports : bouton « Aperçu » à côté d'Excel et PDF (contenu exact du fichier Excel, pages du PDF) avant téléchargement ou impression. Migration 065.
- **6.54.1** : import — l'aperçu ne vérifiait MMTE que trop largement (tout le stock du parc) et dépassait le délai sur les gros parcs (« Le serveur des stocks ne répond pas assez vite ») : vérification limitée aux véhicules absents du fichier (5 s au lieu de 15 à 34 s sur BALLA SEKANDJI), délai d'attente de l'aperçu porté à 2 min.
- **6.54.0** : un véhicule enlevé du PTU (constat MMTE) avec demande de transfert est au stock du parc demandeur, entré à la date du constat d'enlèvement, avec la mention « Constat de réception non fait depuis le … » (retirée au constat de réception ; passe au parc qui le réceptionne si c'est un autre). Import : un véhicule toujours présent d'après MMTE n'est plus sorti par son absence du fichier ; il reste au stock, grisé (« Absent du fichier du parc du … », rouge à partir de 2 fichiers de suite), case « Masquer les véhicules grisés », colonne « À confirmer » à l'export. Tableau de bord et cartes des parcs : « dont réception non faite », « grisés ». Écran PTU : « Parti en parc · constat de réception non fait ». Alerte « Absents du fichier du parc, présents d'après MMTE ». Migration 064.
- **6.53.0** : réceptions attendues. PTU : état « Enlevé du PTU · réception attendue » avec le parc de destination de la demande MMTE, le n° de demande et le nombre de jours ; sans demande : « enlèvement direct, à vérifier ». Date de demande reprise de MMTE (et non de la lecture du CVQ). Alertes : « Réceptions non faites par les parcs » (tableau par parc de destination, plus ancien, arrivée prouvée par le fichier du parc ou le registre MMTE, liste filtrable et exportable) ; délai réglable (2 j). Fiche : « réception par X non faite depuis N j ». Migration 063.
- **6.52.3** + extension **2.0.0** : synchronisation complète en journée — les fiches démarrent après une quinzaine de minutes au lieu de 1 h 30 : détail du CVQ limité à 8 min le jour (30 min la nuit), copie des registres et contrôles du dimanche faits la nuit (22 h – 6 h, dont la complète de 05:00). Étape « Totaux du registre X (n/52) » affichée.
- **6.52.2** : import — découpage des feuilles uniques généralisé : les titres « STOCK… », « ENTRÉES… », « SORTIES… » sont reconnus où qu'ils soient, que chaque tableau ait son propre en-tête ou qu'il partage l'en-tête du haut de la feuille (titres intercalés entre les lignes, ex. « douane au 13-12-2026 »). Le nombre indiqué dans le titre (« … : 194 ») sert de total annoncé. Une ligne de résumé (« STOCK FINAL : … ») ne découpe pas la feuille.
- **6.52.1** : import — une même feuille peut contenir plusieurs tableaux l'un sous l'autre (« STOCK VÉHICULES EXISTANT », « ENTRÉES VÉHICULES DU … », « SORTIES VÉHICULES … », chacun avec son titre et son en-tête, ex. parc MICHA) : la feuille est découpée en blocs « Stock », « Entrées », « Sorties », lus chacun avec son rôle et son total annoncé (rôle modifiable à la vérification). Fonctionne aussi avec deux blocs seulement (ex. entrées et sorties). Auparavant tout était lu comme du stock.
- **6.52.0** : l'outil statue d'après MMTE et le GUCE, avec la source et la date de lecture partout. PTU : « Enlevé / Sortie » du GUCE fait sortir du PTU (avec demande de transfert : « Enlevé du PTU », sinon « Enlèvement direct, à vérifier ») ; détail de chaque devenir « selon MMTE / le GUCE lu le … » ou « selon le fichier du parc ». Déclarations MMTE : S = sortie en transit, C = sortie en consommation, G = sortie en consommation (véhicule en dépôt). Fiche : bloc « Dernier état connu » (dernier statut MMTE, dernier statut GUCE, déclaration, conclusion avec sa source, destination du manifeste à titre d'information). Alertes : « Sortis d'un parc » (déclaration, statuts, dates de lecture ; alerte sans déclaration après le délai), attente au PTU avec statuts MMTE / GUCE. Recherche par liste : colonne « Dernier état connu ». Contrôle à l'import : numéro et régime des déclarations. Mis à jour à chaque lecture de fiche par la synchronisation. Migrations 059 à 062.
- **6.51.0** (extension 1.9.9) : lecture des fiches accélérée — le jour, la synchronisation ne lit que les fiches ; la copie de la page Châssis se fait la nuit (22 h – 6 h) ou quand la file est vide. File de lecture : notre stock présent d'abord (migration 058). Garde : une synchronisation qui n'avance plus depuis 30 min (hors attente normale) fait redémarrer l'extension, la lecture de fond repart seule. Clé de poste refusée : notification Windows. Écran Synchronisation : part de notre stock lue dans MMTE et dans le GUCE (%).
- **6.50.1** : correctif — icône des Alertes inexistante (erreur React n° 130 au démarrage), remplacée par l'icône d'alerte déjà utilisée.
- **6.50.0** : (7) import d'un parc — encadré « Ce que disent MMTE et le GUCE » (entrées reçues au parc / ailleurs / sans réception ; absents déclarés / transférés / enlevés sans réception / sans trace ; non lus mis en lecture), information seulement, résumé noté avec l'import (action `import_controle`). (8) page Alertes + pastille à côté de « Mes suivis » : dépôt bientôt, attente de transfert au PTU, enlevés d'un parc sans réception ailleurs, entrées sans passage par un PTU, écart date du parc / date MMTE ; lecture seule, gardée 30 min, « Recalculer », export ; seuils dans les paramètres (`delai_ptu`, `alerte_transfert` 15 j, `alerte_ecart_dates` 7 j). Constats MMTE : phrases découpées, annulations ignorées ; noms de parcs rapprochés par mots. Migrations 056, 057.
- **6.49.0** : écrans d'import conservés quand on navigue (fiche, recherche, parc…) tant que la page n'est pas actualisée ; champ « Vérifier un châssis avant de valider » (fiche par-dessus l'écran) ; châssis cliquables dans la revue et dans les listes ; à l'import, les absents du fichier sont « Sorties ou transferts » (sauf déclaration, l'historique MMTE / GUCE du châssis confirme ensuite).
- **6.48.0** : import d'un parc — un véhicule sorti d'un PTU qui arrive au parc n'est plus « déjà sorti qui réapparaît » (ordre normal PTU → parc) ; nouveau point « entré(s) au parc sans être passé(s) par un PTU », signalé pour investigation, non bloquant (liste, export Excel, noté dans les anomalies de l'import). Anomalies : « sortis puis réapparus » ne compte plus les sorties de PTU. Migrations 054, 055.
- **6.47.0** : import — la validation montre l'avancement en 4 étapes (enregistrement, dates MMTE, contrôle des PTU, mise en lecture), avec le temps écoulé ; les traitements de suite passent par l'action `import_suite` (une étape par appel) et ne recalculent plus que les châssis du fichier ; le serveur dispose de 2 min par requête (migration 053) au lieu de 8 s. Importer le stock d'un parc : les fichiers s'ajoutent (stock, entrées, sorties) au lieu de remplacer les précédents, liste des fichiers avec retrait un par un. Import groupé : étape affichée sur chaque ligne.
- **6.46.3** : enregistrements GUCE — manifeste (ID Voyage) et statut précisés à chaque fois : étiquettes et boutons de la fiche, de la frise, de l'historique GUCE (bandeau par enregistrement, colonnes Enregistrement / Manifeste / Statut à l'export) et de la Recherche par liste.
- **6.46.2** : libellés GUCE — « Enregistrement le plus récent » / « Enregistrement antérieur », bouton « + enregistrement GUCE antérieur (N) » (fiche, frise, historique GUCE, Recherche MMTE / GUCE, Recherche par liste, export).
- **6.46.1** : Recherche par liste — colonne GUCE : ligne la plus récente, bouton « + autre ligne GUCE (N) » par châssis pour afficher les lignes plus anciennes ; export Excel avec une colonne « GUCE (autres lignes) ».
- **6.46.0** : GUCE — quand la recherche trouve plusieurs lignes pour un châssis, la plus récente (dernier mouvement) s'affiche par défaut partout (fiche, Recherche MMTE / GUCE, Recherche par liste, frise, historique GUCE, tableaux) ; les autres en option (« Voir l'autre ligne GUCE », « + autre ligne GUCE »).
- **6.45.0** : Recherche par liste comme la recherche du tableau de bord — colonnes Nos stocks (« Pas dans nos stocks »), MMTE (manifeste, dernière étape) et GUCE (dernier statut daté), tuiles « Connus de MMTE » / « Connus du GUCE », chaque châssis ouvre la fiche unique même hors stock ; fiches pas encore lues ou de plus de 12 h lues tout de suite avec l'extension (bouton « Lire maintenant dans MMTE et le GUCE », arrêt possible) ou demandées à la synchronisation et affichées dès qu'elles sont lues ; export Excel avec MMTE et GUCE.
- **6.44.5** : annulation de la 6.44.4 — la frise reprend l'ordre précédent à même date et même heure (GUCE avant MMTE).
- **6.44.3** : Recherche technique en une seule requête (`stock_specs_search`) ; page Manifestes plus rapide (colonne `sync_chassis.mmte_manifeste`, comptage groupé) et gardée 120 s ; anomalies gardées 5 min ; caches vidés après chaque import. Migrations 051, 052.
- **6.44.2** : moins de charge sur la base (erreurs « serveur des stocks » par dépassement de temps) — tableau de bord gardé 60 s (vidé après chaque import), compteurs de la synchronisation calculés en une fois et gardés 45 s (`stock_sync_compteurs`), options de la Recherche technique gardées 6 h (recalculées après chaque décodage) ; l'écran Synchronisation n'interroge plus le serveur que toutes les 15 s pendant une synchronisation (60 s sinon) et seulement s'il est affiché. Migration 050 (table `stock_cache`).
- **6.44.1** : PTU — VAQ et écart d'un manifeste calculés d'après les listes lues dans le CVQ quand les totaux MMTE ont été lus avant (ex. M260001001 : VAQ 0 → 5, écart 508 → 503) ; en-tête du manifeste : « N manifesté(s), N vu(s) à quai ». Migration 049.
- **6.44.0** (extension 1.9.8) : synchronisation par catégorie — dans « Synchroniser maintenant », cases à cocher (CVQ des PTU, registres des parcs, tableau de bord MMTE, copie de la page Châssis, fiches véhicules MMTE et GUCE) et raccourcis (Tout, PTU seulement, Parcs seulement, Fiches véhicules seulement) ; la durée ne concerne que les fiches et la copie. Les phases non demandées apparaissent barrées. Les synchronisations planifiées lisent toujours tout. Une extension plus ancienne synchronise tout (message d'avertissement).
- **6.43.0** : PTU — un véhicule ne quitte le PTU que sur preuve. Une demande validée (CVQ) = « En attente de transfert », toujours au PTU. Sortie : constat d'enlèvement du manutentionnaire (« Enlevé du PTU »), constat de réception d'un parc, véhicule dans le fichier d'un parc ou dans l'onglet Entrées du registre MMTE d'un parc (« Parti en parc »), liste « Enlèvements » du CVQ (« Enlèvement direct du PTU ») ; date = date du constat. Table `ptu_etats`, fonctions `stock_ptu_resoudre`, `stock_mmte_constats`, `stock_fr_texte_date` (migration 048), appelées après chaque lecture MMTE, copie de registre, import et lecture du CVQ. Correction du passé : 13 495 sorties « demande » annulées puis résolues sur preuve ; les véhicules en attente sont mis en lecture MMTE. Écran PTU : 5 états, colonnes et tuiles « En attente de transfert » et « Enlevés du PTU », détail daté de chaque devenir ; frise : « En attente de transfert depuis N jours ».
- **6.42.2** : fiche véhicule — bandeau « MMTE lu le … · GUCE lu le … » avec le bouton « Lire maintenant dans MMTE et le GUCE » (ou « Demander la lecture » sans l'extension), sur les deux onglets ; la lecture automatique (fiche de plus de 12 h) part dès l'ouverture, quel que soit l'onglet, et la frise se met à jour à la fin.
- **6.42.1** : la recherche du tableau de bord (saisie ou scan) passe toujours par la page de résultats : la fiche s'ouvre directement, et une fois fermée on la rouvre d'un clic sur la ligne du résultat, ou avec « Ouvrir la fiche (MMTE / GUCE) » pour un châssis hors de nos stocks.
- **6.42.0** : une seule fiche partout — l'onglet « Fiche détaillée » de la fiche véhicule commence par les blocs de la Recherche MMTE / GUCE (Nos stocks, MMTE, GUCE), avec relecture en direct si la fiche a plus de 12 h (extension) ou demande à la synchronisation. Châssis hors de nos stocks : bloc « Nos stocks » avec badge « Pas dans nos stocks » et châssis proche cliquable (aussi dans la Recherche MMTE / GUCE). Recherche du tableau de bord : un châssis complet (un mot, 10 caractères ou plus, lettres et chiffres) ou scanné ouvre directement la fiche, même hors stock ; une fin de châssis de 10 caractères ou plus ouvre le véhicule s'il est seul ; sinon la liste de la Recherche avancée.
- **6.41.0** : fiche véhicule — tableau « Historique GUCE » sous la frise du Parcours (Référence Marchandise, Type Unité de Manutention, Opération, Type, Date, Heure ; toutes les opérations ; export Excel / PDF) ; mêmes 6 colonnes dans le bloc GUCE de la fiche détaillée et de la Recherche MMTE / GUCE. Données reprises de la fiche GUCE déjà lue (unité de manutention), sans relecture.
- **6.40.0** : PTU — chaque châssis des listes d'un manifeste est cliquable (Manifestés, VAQ, Écart, et les listes VAQ / Écart de tous les manifestes) et ouvre sa fiche avec le Parcours MMTE / GUCE. Nouvel onglet « Manifestés » (vus à quai + écart, filtre, export) ; la colonne Manifestés du tableau l'ouvre. Châssis hors de nos stocks : fiche « Hors de nos stocks » construite à partir des fiches MMTE / GUCE lues et de la copie de la page Châssis (action `vehicle` avec `hors_stock`), lecture demandée si la fiche n'est pas lue ou date de plus de 12 h.
- **6.39.0** : tout mouvement MMTE ou GUCE fait relire la fiche sans attendre (motif « mouvement », priorité 3, juste après les recherches) — véhicule apparu ou disparu de l'onglet Entrées d'un registre, ligne changée dans la page Châssis (CVQ, BESC, dates, manifeste, BL), nouvelle demande ou nouvel enlèvement au CVQ (une seule fois par indice, table `mouvements_vus`), sortie ou transfert déclaré par un parc à l'import. Relecture de fond des véhicules présents : tous les 7 jours, MMTE et GUCE (au lieu de 30 jours, MMTE seul). Migration 047.
- **6.38.0** : recherche sur tous les appareils (téléphone compris) — la Recherche MMTE / GUCE affiche d'abord les fiches déjà lues (synchronisation, autres postes, copie de la page Châssis ; action `fiches_stockees`), avec « lu le … » ; avec l'extension, une fiche de plus de 12 h est relue en direct et enregistrée pour tous ; sans extension, un châssis jamais lu est demandé et marqué « Pas encore lu ». Plus de mention du poste synchroniseur ni de l'extension hors de l'écran Synchronisation (assistant d'installation replié sur ordinateur, masqué sur téléphone ; carte « Poste synchroniseur » masquée sur téléphone).
- **6.37.0 / extension 1.9.7** : écran Synchronisation à jour pendant la synchronisation — journal et résumé envoyés toutes les 30 s, tuile « en cours depuis », file d'attente au nombre exact (elle restait bloquée à 1 000) ; étapes sautées marquées ✗ et encadré rouge quand MMTE ou le GUCE n'est pas accessible ; message Windows immédiat si MMTE refuse la connexion.
- **6.36.0 (complément, base)** : véhicules « à confirmer » — dépôt calculé au même jour l'année suivante aussi dans le tableau de bord, les rapports, les vues par navire / manifeste, « À régulariser » et les anomalies (migration 046, `stock_depot_calc`) ; leurs châssis mis en file prioritaire pour lire leur date d'enregistrement dans MMTE.
- **6.36.0** : date de référence = date d'enregistrement du manifeste dans MMTE (règle de calcul du dépôt de MMTE), pour tout l'outil — séjour, dépôt, tableau de bord, rapports, listes, exports, frise. Sources dans l'ordre : copie de la page Châssis, registre MMTE, fiche MMTE, CVQ des PTU, liste des manifestes MMTE (migrations 043–045, fonction `stock_mmte_dates_chassis`, recalée après chaque lecture MMTE, CVQ, import et liste des manifestes). Dépôt : celui de MMTE, sinon même jour l'année suivante. La date du fichier du parc est gardée (`date_arrivee_parc`, « Arrivée déclarée par le parc ») ; un import ne remplace plus une date MMTE (déclencheur, sauf champ verrouillé). Sans date MMTE : date du parc marquée « à confirmer ».
- **6.35.0** : frise — la situation suit MMTE : « Au parc X depuis N jours » à partir du constat de réception (date et heure), « En dépôt depuis N jours » à la date d'entrée en dépôt (MMTE, sinon calculée) ou « Passe en dépôt dans N jours » ; après le constat d'enlèvement (exploitant), séjour et dépôt passent en « pendant N jours » et « Sorti le … » conclut (déclaration, avant / après le dépôt) ; transfert : nouveau séjour au parc suivant, le dépôt continue ; sans constat de réception, séjour d'après le fichier du parc ; nom du parc MMTE rapproché de nos parcs.
- **6.34.0** : frise de la fiche véhicule — par défaut MMTE et GUCE seulement ; l'historique déclaré par les parcs (fichiers, PTU) s'affiche avec le bouton orange « + historique du parc (N) », intercalé à sa date dans la même couleur (point creux, encadré en pointillés) ; à même date et même heure, le GUCE passe avant MMTE ; l'export PDF reprend ce qui est affiché.
- **6.33.1 / extension 1.9.6** : la lecture des fiches et la copie commencent bien plus tôt — le détail du CVQ (description, poids, très long) n'est plus lu qu'à la complète, 30 minutes au plus ; une synchronisation manuelle vaut pour la complète du jour (pas de complète relancée juste après) ; étapes affichées pendant la synchronisation (connexions › CVQ › registres › tableau de bord › fiches et copie) ; message Windows à chaque fin ou arrêt (sauf la file des 5 minutes), même application fermée, et message dans l'outil si l'écran est ouvert.
- **6.33.0 / extension 1.9.5** : « Synchroniser maintenant » avec choix de la durée (30 min, 1 h, 2 h, 4 h, autre durée en heures et minutes, jusqu'à une heure donnée, jusqu'à ce que tout soit lu, sans fin), avancement en direct (fiches MMTE, pages de la copie, temps restant) et bouton « Arrêter » ; lecture de fond réglable (la nuit sur une plage horaire, toujours, désactivée) qui lit toutes les fiches jamais lues et la copie de la page Châssis par tranches alternées de 5 minutes ; les synchronisations de 05:00 / 14:00 passent en priorité puis la lecture reprend (temps restant gardé) ; une synchronisation restée « en cours » sur le même poste est close au démarrage de la suivante.
- **6.32.1 / extension 1.9.4** : message clair « actualisez cette page (F5) » quand l'extension a été mise à jour ou rechargée (au lieu de EXTENSION_RECHARGEE) ; copie de la page Châssis corrigée — Livewire ne renvoie pas le HTML d'une page inchangée, la page 1 n'était donc jamais lue et la copie se croyait terminée sans rien copier ; elle repart de la page 1.
- **6.32.0** : fiche véhicule — vue « Parcours » en frise chronologique (par défaut) : manifeste, CVQ, demandes et constats (MMTE), mouvements GUCE, entrées / sorties / transferts des parcs avec contrôle « confirmée MMTE », « non vu dans MMTE », « encore en entrée dans MMTE » d'après la copie des registres, puis la situation du jour ; filtres MMTE / GUCE / Parcs, export PDF. « Fiche détaillée » garde l'ancienne présentation (justifications, modifications).
- **6.31.0** : historique des recherches — « Récentes » sous chaque barre de recherche (recherche rapide, Recherche avancée, Recherche par liste, Recherche technique, Recherche MMTE / GUCE, registre MMTE), par utilisateur et par écran, gardées sur le serveur (PC et téléphone) : relancer d'un clic, épingler, effacer ; résultat de chaque recherche affiché (présent au parc X, inconnu, N véhicules…). Journal des recherches pour l'administrateur (Administration stock → Journal des recherches : qui, quoi, quand, depuis quel écran ; filtres, export Excel / PDF), gardé 12 mois (migration 042).
- **6.30.4 / extension 1.9.3** : CVQ des PTU lu en trois passes — A) page Châssis de MMTE recherchée par n° de manifeste (50 par page : VAQ et écart d'un coup, environ 3 fois plus vite que les listes du CVQ à 10 par page), B) demandes et enlèvements, C) détail du CVQ en dernier ; « Lire maintenant dans MMTE » affiche les châssis dès la passe A et n'attend plus la lecture du CVQ en cours (lectures directes en parallèle).
- **6.30.3** : fiche d'un manifeste PTU — bouton « Lire maintenant dans MMTE » (listes VAQ, demandes, enlèvements et écart de ce seul manifeste, sans attendre la lecture du CVQ en cours) et « Relire ce manifeste » ; message clair quand une liste n'est pas encore lue.
- **6.30.2 / extension 1.9.2** : lectures longues de MMTE confiées à la page de lecture qui renvoie le résultat par message (Chrome arrêtait le service de l'extension au-delà de 5 minutes d'attente : synchronisations bloquées « en cours », liste du CVQ jamais terminée) ; CVQ : en-têtes des 10 derniers manifestes enregistrés dès la lecture de la liste (manifestés, VAQ, écart visibles tout de suite), listes lues ensuite, une erreur sur un manifeste n'arrête plus les autres.
- **6.30.1 / extension 1.9.1** : PTU — les 10 derniers manifestes de chaque PTU, avec ou sans vus à quai, du plus récent au plus ancien (la liste du CVQ de MMTE n'est pas triée par date : elle est maintenant lue en entier puis triée) ; chiffres et listes VAQ / Écart calculés sur ces 10 manifestes ; « Voir aussi les plus anciens » à la demande.
- **6.30.0 / extension 1.9.0** : copie de MMTE dans l'application par le poste synchroniseur (lecture seule) — page Châssis recopiée en entier par petits morceaux (reprise là où elle s'est arrêtée, puis nouveautés en tête de liste), registres reliés à un parc recopiés en entier (onglet Entrées) ; fiche véhicule, recherche, vue par manifeste (colonne « Manifestés (MMTE) ») et onglet Registre alimentés par la copie, même sans extension ; « Contrôler avec la copie » dans l'onglet Registre ; contrôles du dimanche faits depuis la copie.
- **Sécurité** (6.17.0, audit du 22/11/2026) :
  - droits d'administrateur seulement avec une adresse e-mail **vérifiée** (règles Firestore, serveur, application ; bandeau « Confirmez votre adresse e-mail » avec « Renvoyer le lien ») ;
  - administrateurs de secours du serveur hors du code : secret `ADMINS_SECOURS` ou, à défaut, table privée `stock_secrets` (clé `admins_secours`) ;
  - lancer, remplacer ou rouvrir un inventaire (liste MMTE) : administrateurs ; un agent peut clôturer ; suppression définitive d'un pointage : administrateurs ;
  - serveur : création de parcs réservée aux administrateurs, réglage « Droits » appliqué partout, dates contrôlées, messages d'erreur internes masqués, pièces jointes ajoutées/retirées en une écriture, manifeste PTU sans doublon ni véhicules orphelins, panne NHTSA réessayée ;
  - fichiers joints : PDF, photos (JPEG, PNG, WebP, HEIC), Word, Excel seulement (type déduit de l'extension) ;
  - SheetJS 0.20.3 hébergé dans `lib/`, pdf.js sans génération de code, service worker limité aux fichiers de l'application, code invité de 8 caractères minimum (migration 023).
- **À faire** sur le tableau de bord : fichiers attendus, sorties non justifiées, dépôts proches, véhicules sans date.

