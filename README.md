# MicroShip

Un établi pour construire des circuits logiques à partir de transistors, les simuler, puis les réutiliser comme composants.

**[Essayer dans le navigateur](https://maximcuynat.github.io/micro-ship/)** · **[Télécharger l'application](https://github.com/maximcuynat/micro-ship/releases/latest)** (macOS, Windows)

![Une porte NAND faite de quatre transistors : les fils à 1 sont verts](docs/nand.png)

## Du transistor au composant

Une porte NAND se construit avec quatre transistors. Enregistrée, elle devient un bloc que l'on pose dans un autre circuit : ici deux NAND forment une porte ET.

![Une porte ET faite de deux composants NAND](docs/composants.png)

Chaque composant a sa propre forme, redimensionnable, avec ses broches placées où l'on veut.

![La vue Forme : le composant et ses broches sur ses quatre côtés](docs/forme.png)

## Ce qu'on peut faire

- **Dessiner** sur un quadrillage : transistors N et P, interrupteur, poussoir, entrées et sorties.
- **Câbler** à angle droit en deux clics. Quand on déplace un bloc, ses pistes suivent sans créer de court-circuit.
- **Simuler** en direct : les signaux sont visibles sur les fils, les courts-circuits en rouge, et un mode lent montre la propagation étage par étage.
- **Cadencer** avec une horloge : pause, pas à pas, 1 Hz, 10 Hz ou maximum.
- **Grouper les fils** en bus de 2 à 256 bits, avec répartiteur, entrée et afficheur de nombre.
- **Ranger** ses composants dans des dossiers, les imbriquer, les exporter et les importer en un fichier.

Tout reste sur la machine : le projet est enregistré dans le navigateur ou l'application.

## Raccourcis

La touche **H** affiche la liste complète. Les principaux :

| Geste | Effet |
|---|---|
| Glisser le fond, molette | Se déplacer, zoomer |
| ⇧ + glisser | Sélectionner une zone |
| R | Tourner le bloc |
| Échap | Revenir à la sélection |
| ⌘/Ctrl + S | Enregistrer le brouillon comme composant |
| ⌘/Ctrl + Z, ⇧ Z | Annuler, rétablir |

## Installer l'application

Les installateurs sont dans les [releases](https://github.com/maximcuynat/micro-ship/releases/latest). Ils ne sont pas signés :

- **macOS** : glisser l'application dans Applications, puis clic droit et « Ouvrir ». Si macOS la refuse encore : `xattr -cr /Applications/MicroShip.app`.
- **Windows** : « Informations complémentaires » puis « Exécuter quand même ».

## Développer

TypeScript et Canvas 2D, sans bibliothèque à l'exécution. Vite pour le site, Electron pour l'application.

```sh
npm install
npm run dev      # le site en local
npm test         # la logique du circuit et de la simulation
npm run build    # vérification des types et construction du site
npm run app      # l'application de bureau
npm run dist     # les installateurs macOS et Windows
```

| Fichier | Rôle |
|---|---|
| `src/model.ts` | Le circuit : pistes, blocs, sélection, enregistrement |
| `src/sim.ts` | La simulation |
| `src/route.ts` | Le tracé des pistes et le déplacement |
| `src/project.ts` | Les composants et les dossiers |
| `src/main.ts` | L'interface et le dessin |

## La suite

Construire un petit processeur 8 bits à partir de ces portes, étape par étape : portes, additionneur et unité de calcul, registres, puis séquencement et mémoire. Le jeu d'instructions s'inspire de [BatPU](https://github.com/mattbatwings/BatPU), de mattbatwings.
