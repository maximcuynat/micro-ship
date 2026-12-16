# MicroShip : canvas de logique binaire

## Design validé (2026-12-11)

- Un canvas TypeScript (Vite, Canvas 2D natif, aucune bibliothèque) pour dessiner des circuits à la main.
- Grille de cases : vide, piste ou transistor. Les cases voisines se relient automatiquement.
- Outil piste : clic gauche maintenu pour peindre. Clic droit pour effacer (dans les deux outils).
- Outil transistor : un clic pose un transistor d'une case. Touche R pour le tourner (grille en haut, à droite, en bas, à gauche).
- Hors périmètre : simulation, sauvegarde, zoom, annulation, portes logiques.

## Plan

- [x] Projet Vite + TypeScript strict (`package.json`, `tsconfig.json`, `index.html`)
- [x] Grille et rendu du canvas (net sur écran haute densité)
- [x] Outil piste (tracé continu même en glissant vite) et effacement au clic droit
- [x] Outil transistor avec aperçu sous le curseur et rotation à la touche R
- [x] Vérification : `npm run typecheck` et `npm run build`

## Étape 2 : zoom, déplacement, mémoire, barre du bas (2026-12-11)

- [x] Les pistes suivent les lignes du quadrillage (segments entre intersections), trait simple gris (état 0)
- [x] Transistor en module : boîtier centré sur une intersection, trois broches sur les intersections voisines
- [x] Zoom à la molette autour du curseur, déplacement au clic molette ou Espace + glisser
- [x] Dessin, vue et outil mémorisés dans `localStorage` et restaurés au rechargement
- [x] Barre d'outils en bas avec une icône SVG par outil
- [x] `npm run build` passe
- [x] Vert pour l'état 1 (fait avec la simulation, étape 6)
- [ ] Interaction vérifiée dans un navigateur

## Étape 3 : pose des pistes au clic (2026-12-11)

- [x] Premier clic gauche : début de la pose. Clics suivants : points de passage, la pose continue
- [x] Segments droits entre deux points (l'axe dominant du curseur), les angles se font aux points de passage
- [x] Clic droit ou Échap : arrête la pose, les segments déjà posés restent
- [x] `npm run build` passe

## Étape 4 : finition visuelle (2026-12-11)

Direction : banc de mesure, signal vert sur réticule sombre. Le vert ne sert qu'à l'état 1.

- [x] Outil actif en surface relevée, sans vert
- [x] Module transistor en neutres, la grille se lit à sa plaque
- [x] Barre recalée sur la grille de 4, filets à 8 %, icônes 18 px, survol, focus clavier
- [x] Raccourcis en capuchons de touche
- [x] Réticule : ligne marquée toutes les 8 cases
- [x] `npm run build` passe

## Étape 5 : outil souris et sélection (2026-12-11)

- [x] Outil souris dans la barre : clic pour sélectionner une pièce ou une piste
- [x] Zone de sélection en glissant (transistors dont le centre est dedans, pistes entièrement dedans)
- [x] R tourne les transistors sélectionnés sur place ; Suppr supprime la sélection ; Échap désélectionne
- [x] `npm run build` passe

## Étape 6 : simulation (2026-12-11)

Règles retenues :

- **Jonctions** : on compte les bras d'une intersection (pistes et broches de transistor). Jusqu'à 3 bras, tout est relié et un T affiche un point. À 4 bras, seuls les bras en face se touchent, sauf si un point est posé. Un bloc posé sur l'intersection relie tout.
- **Pose** : une piste qui commence ou se termine sur une intersection à 4 bras y pose un point (on a visé cet endroit). Une intersection simplement traversée reste un croisement sans contact.
- **Valeurs** : null (non alimenté), 0, 1, erreur (0 et 1 sur le même fil).
- **Transistors** : N conduit si la grille vaut 1, P si elle vaut 0. Grille à null ou en erreur : ne conduit pas.
- **Temps** : la simulation avance par pas de 40 ms, chaque pas lit les grilles du pas précédent (une bascule garde sa valeur).
- **Erreur** : le fil passe en rouge et la simulation s'arrête. Elle repart à la prochaine modification ou bascule d'interrupteur.
- **Modification** : toute modification du circuit remet les valeurs à null ; basculer un interrupteur ne remet rien à zéro.

Plan :

- [x] `src/model.ts` : circuit, règles de pose, sélection, copie, format de fichier (sans navigateur)
- [x] `src/sim.ts` : calcul des fils et pas de simulation (sans navigateur)
- [x] Blocs : source (1), masse (0), interrupteur, sortie, transistor P ; outil point
- [x] Couleurs : null gris sombre, 0 gris clair, 1 vert, erreur rouge ; la sortie prend la couleur de son fil
- [x] Outil souris : déplacer la sélection en la glissant, clic sur un interrupteur pour le basculer
- [x] Copier, couper, coller ; annuler, rétablir (200 étapes)
- [x] Export et import d'un fichier JSON ; l'ancien enregistrement du navigateur reste lisible
- [x] Tests : 32 tests (`npm test`) sur le modèle et le moteur
- [x] Clic droit : retour à l'outil Sélection depuis un outil de bloc ou de point ; avec l'outil piste, il arrête la pose ou efface ; avec Sélection, il efface
- [x] Ronds de connexion sur le bord des entrées et sorties : un par côté, puis seulement les côtés reliés dès qu'une piste arrive
- [x] Ctrl/⌘ + A : tout sélectionner
- [x] Un T déjà relié le reste quand un quatrième bras arrive (piste, broche posée, tournée, collée ou déplacée)
- [x] Poussoir : nouveau bloc, vaut 1 tant que le clic est maintenu (outil Sélection), toujours relâché à la relecture
- [ ] Horloge : non faite (non demandée dans la réponse au point 10)
- [ ] Interaction vérifiée dans un navigateur

## Étape 7 : publication (2026-12-11)

- [x] `vite.config.ts` : chemins relatifs pour GitHub Pages
- [x] `.github/workflows/deploy.yml` : tests, construction et publication sur Pages à chaque push sur `main`
- [x] Application de bureau Electron : `electron/main.cjs`, réglages electron-builder dans `package.json`
- [x] `npm run app` (lancer l'application) et `npm run dist` (fabriquer le `.dmg` et le `.exe` dans `release/`)
- [x] Fabrication du `.dmg` et du `.exe` (leur lancement n'est pas vérifié)
- [x] Dépôt public, tag `v0.0.1`, release et site en ligne

## Étape 8 : blocs Input et Output, contraste (2026-12-15)

But : préparer la création de composants (étape suivante, hors périmètre ici).

- [x] Blocs Input (clic = bascule 0/1) et Output, chacun avec un nom unique, renommable (double clic ou Entrée)
- [x] Source (1) et masse (0) supprimées ; les anciens dessins les relisent comme des interrupteurs à 1 ou à 0
- [x] Texte et icônes en blanc, filets et fils plus contrastés
- [x] Tests, construction, vérification à l'écran

## Revue

- `npm run build` et `npm test` passent (32 tests : valeurs, court-circuit, croisements, T, broche comme bras, inverseur dessiné, NON-ET, bascule SR, déplacement, copie, export/import, ancien format).
- L'interface (`src/main.ts`, `index.html`) n'est couverte par aucun test et n'a pas été vue dans un navigateur.
- Limite connue : un court-circuit qui ne dure qu'un pas (pendant une commutation) arrête aussi la simulation.
- Limite connue : modifier le circuit efface l'état des bascules.

### Étape 8

- `npm test` (37 tests) et `npm run build` passent.
- Vu à l'écran dans Electron, avec de vrais clics : affichage, bascule d'un Input, renommage d'un Output, relecture d'une ancienne source.
- Deuxième passe à l'écran : pose d'Inputs et d'un Output depuis la barre, noms attribués automatiquement.
- Non essayés à l'écran : collage, annulation d'un renommage.
- Limite : un double clic sur un Input le bascule deux fois avant d'ouvrir la saisie (brève impulsion).
- À prévoir pour les composants : l'alimentation passe désormais par un interrupteur ou un Input ; un Input deviendra une broche, un interrupteur restera interne.

## Étape 9 : transistor animé, aide à la touche H (2026-12-15)

- [x] Canal en levier qui se ferme quand le transistor conduit, points qui circulent dans le sens du courant
- [x] Aide masquée par défaut, touche H ou bouton « H Aide »
- [x] Tests, construction, vérification à l'écran

- `npm test` (40 tests) et `npm run build` passent. Vu dans Electron : inverseur animé avec l'Input à 0 puis à 1, aide ouverte puis refermée avec H.
- Levier contrôlé sur des captures pendant la transition. Non essayé : réglage système « réduire les animations ».

## Étape 10 : composants (2026-12-15)

Choix de l'utilisateur : tout en une fois ; modifier un composant change tous ses blocs ; dossiers et sous-dossiers ;
double clic sur un bloc = l'ouvrir ; on définit le circuit (dedans) et la forme (dehors).
Alimentation : interrupteurs internes, pas de VCC/GND (déduit de « on l'ouvre et on le règle »).

- [x] `model.ts` : bloc « composant » (référence + forme), rectangle à broches sur le bord ; pistes et blocs refusés dedans
- [x] `sim.ts` : mise à plat récursive ; les inputs internes ne pilotent rien, les interrupteurs internes gardent leur état
- [x] `project.ts` : dossiers, composants, forme, anti-récursion, enregistrement, migration de l'ancien dessin, import qui ajoute sans écraser
- [x] Panneau arborescence à gauche : créer, renommer, supprimer (refusé si utilisé), déplacer, glisser sur le canvas
- [x] Vue « Forme » : taille du rectangle et place des broches
- [x] Un historique par composant ; tests, construction, vérification à l'écran
- [x] Outil Sélection : glisser le fond déplace la vue, Maj + glisser sélectionne une zone
- [x] Piste : arriver sur un point de connexion termine la pose ; dans le vide, c'est un coude

### Revue de l'étape 10

- `npm test` (53 tests) et `npm run build` passent.
- Vu dans Electron avec de vrais clics : migration de l'ancien dessin, création et nommage, glisser sur le canvas, NOT posé qui inverse, deux pistes enchaînées sans Échap, déplacement de la vue, double clic pour ouvrir, vue Forme (largeur et broche déplacée), refus de récursion, rangement dans un dossier, rechargement.
- Non essayés à l'écran : import et export de projet, suppression, sous-dossier, copier-coller d'un composant.
- Limites : les créations, rangements, suppressions et changements de forme ne s'annulent pas ; déplacer une broche ne déplace pas les pistes déjà tirées ; un composant qui grandit peut recouvrir ses voisins ; un composant posé ne tourne pas.

## Étape 11 : brouillon, ⌘/Ctrl S, forme à arêtes, fil entier, vitesse (2026-12-15)

- [x] Démarrage sur un « Brouillon » ; ⌘/Ctrl S l'enregistre dans l'arborescence et ouvre la saisie du nom ; un nouveau brouillon prend sa place
- [x] Vue Forme : canvas quadrillé, quatre arêtes à tirer, broches à glisser, « Forme automatique »
- [x] Un clic sur une piste prend tout le fil (jusqu'à un bloc, une broche ou une jonction) ; supprimer ou déplacer vaut pour tout le fil
- [x] Déplacer ou modifier ne remet plus le schéma à zéro : chaque fil resté en place garde sa valeur (les bascules aussi)
- [x] Composants compilés une fois (pas une fois par exemplaire), pas de simulation sur tableaux d'entiers
- [x] Migration en classes (après le commit 7f811d3) : `Circuit` (modèle), `Netlist` et `Simulation` (simulation), `Project` (arborescence). Formats de fichier inchangés, testé avec un fichier écrit avant la migration. `Component` et `footprint` restent des données et des fonctions libres.

Banc (800 transistors, deux niveaux de composants), avant → après :

| | avant | après |
|---|---|---|
| construction des fils | 4,7 ms | 1,2 ms |
| un pas de simulation | 0,075 ms | 0,012 ms |

Un pas est lancé toutes les 40 ms : le calcul n'est pas ce qui limite aujourd'hui. Des classes seules ne le rendraient pas plus rapide.

Vu à l'écran (Electron, vrais clics) : un clic sélectionne et supprime les 14 cases d'un fil, l'annulation les rend ; ⌘S range le brouillon et ouvre le nom ; les quatre arêtes se tirent (largeur, hauteur, coin haut-gauche qui suit) ; une broche passe sur un autre côté.
Non essayés : import/export de projet, suppression de composant, copier-coller de composant, perte de valeurs internes d'un composant déplacé.

- Migration : 59 tests, `tsc` propre, deux parcours à l'écran rejoués (brouillon, ⌘S, pose, double clic, forme à arêtes, dossiers, rechargement). Débit non remesuré après la migration.

## Étape 12 : interface refaite, sans icône dans les panneaux (2026-12-15)

- [x] Une échelle : contrôle 32, barre 40, marge 16, texte 13/16 et 12/16, graisses 400 et 500, rayons 12 (surfaces) et 8 (contrôles)
- [x] Arborescence sans icône : dossier en gras avec son nombre d'éléments, actions au clic droit (ouvrir, renommer, supprimer en deux temps), boutons « Nouveau » et « Dossier »
- [x] Tout est centré sur l'axe de la barre d'outils (onglets, vue Forme et ses consignes), barres du haut à 40 de haut, colonne de gauche de la marge haute à la marge basse
- [x] Mesuré à l'écran : hauteurs de contrôles 32 (touches 24), barre et onglets centrés en x = 600 sur 1200
- [x] Bug trouvé et corrigé : confirmation de suppression qui plantait au second clic

## Étape 13 : tout effacer depuis le panneau (2026-12-16)

- [x] ⌘/Ctrl A dans le panneau des composants sélectionne tout, Suppr puis confirmation efface tout (brouillon compris) ; aussi au clic droit dans le vide
- [x] 60 tests ; à l'écran : ⌘A sur le canvas ne touche pas au panneau, confirmation, rechargement vide (confirmation validée au clic, touche Entrée non vérifiée)

## Étape 14 : mini PC, étape 0 — horloge et vitesse (2026-12-16)

- [x] Bloc Horloge (kind `clock`), une seule phase pour tout le circuit, y compris dans les composants posés ; jamais enregistrée ni dans l'historique
- [x] L'horloge ne bascule que quand le circuit est stable : la période ne peut pas être « trop courte »
- [x] Vitesses : Lent (un étage par battement), 1 Hz, 10 Hz, Max ; pause et pas à pas
- [x] Tests : diviseur par deux en NAND piloté par `Simulation.tick()` ; horloge dans un composant posé deux fois
- [x] Barre de commande visible quand le circuit a une horloge ; vérification à l'écran

## Étape 15 : mini PC, étape 0 — bus 8 bits, au choix

Décision : pas de second type de piste. Une piste ordinaire devient un bus quand elle touche une broche de 8 bits
(répartiteur, entrée 8 bits, afficheur). Le modèle des pistes, la sélection et les fichiers des pistes ne changent pas ;
`Netlist.build` déplie un bus en 8 fils ordinaires, `step()` ne change pas. Tout reste faisable à plat.

- [x] Répartiteur (8 pistes ↔ 1 bus), entrée 8 bits, afficheur de nombre ; broches de 8 bits sur les composants
- [x] Une piste simple qui touche un bus est signalée, sans arrêter la simulation
- [x] Démo dans les deux sens : un nombre affiché avec 8 pistes à plat, et avec un bus

Revue : 74 tests, `tsc` et build propres. La fréquence 10 Hz est vérifiée par un test (la capture d'écran est trop lente pour la mesurer). À l'écran : horloge à 1 Hz, pause, pas, vitesse gardée au rechargement ;
173 passe d'une entrée 8 bits à un afficheur par deux répartiteurs et 8 pistes ; une piste simple sur un bus est signalée.
Limites : une seule horloge (même phase partout) ; bus de 8 bits seulement ; la forme d'un composant ne distingue pas
visuellement les broches 8 bits dans l'éditeur .
Sans horloge, la barre ne montre que « Lent » ; par défaut les signaux se propagent désormais d'\''un coup. Vérifié aussi à l'\''écran : composant à broches 8 bits posé en glissant (201), mode Max visible.

## Étape 16 : bus compact et largeur réglable (2026-12-16)

Retour de l'utilisateur : le répartiteur est trop gros, et la largeur doit se choisir (2 à 256 bits).

- [x] Répartiteur : un peigne d'une colonne, bus à un bout, une piste par case des deux côtés, bit 0 près du bus ; R tourne dans les quatre sens
- [x] Largeur par bloc (répartiteur, entrée, afficheur, broche de composant) ; champ « Bits » dans la barre du bas
- [x] Nombres en BigInt, écrits en texte dans le fichier ; l'ancienne forme 8 bits est relue
- [x] Largeurs différentes sur un même fil : signalé en rouge
- [x] Tests 2, 16, 64 et 256 bits, aller-retour d'enregistrement, redimensionnement ; vérification à l'écran

Revue : 77 tests, `tsc` et build propres. À l'écran : champ « Bits » (8 puis 16), 40201 à travers deux peignes de 16 pistes,
peignes debout et couché, rechargement. Limites : au-delà de 32 bits l'afficheur montre la fin en hexadécimal ;
un peigne de 256 pistes fait 256 cases ; les répartiteurs posés avec l'ancienne forme sont à rebrancher.

- [x] Échap ramène toujours à l'outil Sélection, y compris depuis un champ, un menu ou la vue Forme

## Étape 17 : pistes à angle droit et pistes qui suivent au déplacement

- [x] `src/route.ts` : chemin sur le quadrillage qui ne crée aucun contact non voulu (blocs, points, broches, pistes)
- [x] Outil Piste : un seul clic pose un angle droit ; l'axe suit le début du geste ; contourne les composants
- [x] Déplacement : les pistes branchées suivent ; seules les pistes branchées ou recouvertes sont recalculées
- [x] Déplacement : pas de superposition avec un autre bloc (la position est refusée au lieu de l'écraser)
- [x] Test : pour tous les décalages, les connexions avant et après sont identiques
- [x] Vérification à l'écran
- [x] Chaque piste garde le côté par lequel elle touche son point d'accroche

Revue : connexions comparées avant et après sur 8000 circuits tirés au hasard (150 dans `npm test`). Ce tirage a trouvé
huit sortes de courts-circuits ou de coupures que les exemples écrits à la main ne voyaient pas. Tracé et déplacement
essayés à l'écran. Une position qui créerait un contact ou n'a pas de chemin est refusée : le bloc reste à la dernière
position possible.

Limite connue : un ruban de pistes parallèles serré (deux peignes de 16 à 6 cases) ne se décale que dans 9 positions sur 81,
faute de colonnes pour 16 coudes. Le sélectionner en entier (⇧ glisser) le déplace d’ n bloc.

## Étape 18 : retouches et en-tête

- [x] Sans horloge, le ralenti est un bouton de la barre d'outils
- [x] Aide en trois groupes ; infobulles « Entrée » et « Sortie »
- [x] En-tête : nom et broches, bouton « Enregistrer » pour le brouillon, bascule Circuit / Forme à pastille glissante

## Étape 19 : défauts trouvés à l'audit

- [x] Les barres se centrent sur la zone de dessin ; largeur minimale de l'application : 960
- [x] En mode Forme, la barre ne garde que Exporter et Importer ; la forme est sur le même axe
- [x] « entrée / sortie » dans les textes du mode Forme

## Étape 20 : version 0.0.2 et page GitHub

- [x] README en français avec trois captures, fiche du dépôt
- [x] Version 0.0.2, installateurs construits (application arm64 lancée), tag et release sur `main`
