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
- [ ] Vert pour l'état 1 : la couleur est prête, mais rien ne met une piste à 1 tant qu'il n'y a ni source ni simulation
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
- [ ] Fabrication réelle du `.dmg` et du `.exe` : non vérifiée (le bac à sable bloque le cache d'Electron), à lancer en local
- [ ] Dépôt public, tag `v0.0.1`, release : commandes à lancer par l'utilisateur

## Revue

- `npm run build` et `npm test` passent (32 tests : valeurs, court-circuit, croisements, T, broche comme bras, inverseur dessiné, NON-ET, bascule SR, déplacement, copie, export/import, ancien format).
- L'interface (`src/main.ts`, `index.html`) n'est couverte par aucun test et n'a pas été vue dans un navigateur.
- Limite connue : un court-circuit qui ne dure qu'un pas (pendant une commutation) arrête aussi la simulation.
- Limite connue : modifier le circuit efface l'état des bascules.
