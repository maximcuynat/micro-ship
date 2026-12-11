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

## Revue

- `npm run build` (typecheck strict + build Vite) passe. Versions : TypeScript 7.0.2, Vite 8.4.2.
- Choix faits pendant la réalisation : grille infinie ; la molette zoome, Espace + glisser ou clic molette déplace ; poser un module à côté d'un autre remplace le voisin ; R tourne le transistor sous le curseur, sinon le prochain posé.
- Non vérifié : l'interaction dans un navigateur (tracé, effacement, zoom, déplacement, restauration au rechargement).
- Ouvert : ce qui doit mettre une piste à 1 (vert).
