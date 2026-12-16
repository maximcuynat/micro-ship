# Leçons

- **Contraste (2026-12-15)** : le texte et les icônes de l'interface sont en blanc franc (`#ffffff`). Pas de gris atténué pour ce qui doit se lire. Le gris reste réservé à l'état des fils (null, 0).
- **Gestes les plus fréquents (2026-12-15)** : dans l'outil par défaut, le déplacement de la vue se fait en glissant le fond au clic gauche, pas au clic molette.
- **Pose de piste (2026-12-15)** : un trait qui arrive sur un point de connexion termine la pose ; le clic suivant choisit un nouveau départ.
- **Interface (2026-12-15)** : pas d'icône dans les panneaux (la barre d'outils garde les siennes) ; une seule échelle de tailles (contrôle 32, barre 40, marge 16, texte 13 et 12) ; tout ce qui est flottant est centré sur le même axe que la barre d'outils. Mesurer les boîtes avec `getBoundingClientRect` avant de dire que c'est aligné.
- **Actions sur les données (2026-12-16)** : ne pas demander à l'utilisateur de coller une commande en console pour gérer ses circuits. Ce qu'il doit pouvoir faire se fait dans l'application, au clavier.
- **Blocs (2026-12-16)** : les préférer compacts et orientables dans les quatre sens ; une taille fixe (8 bits) doit être un réglage.
- **Déplacer sans rien casser (2026-12-16)** : une piste recalculée garde le côté d'accroche à chaque bout. Comparer les connexions avant et après sur des circuits au hasard, pas seulement sur des exemples.
- **En-tête (2026-12-16)** : un nom et deux boutons posés à plat ne suffisent pas. Montrer l'état (broches, non enregistré), une action claire, et un sélecteur de mode qui se voit comme tel.
