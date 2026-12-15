// Les icônes de l'arborescence : le même jeu de traits que la barre d'outils (24 × 24, trait 2).

const svg = (body: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  open: svg('<path d="M6 9l6 6 6-6" stroke-linejoin="round" />'),
  closed: svg('<path d="M9 6l6 6-6 6" stroke-linejoin="round" />'),
  component: svg('<rect x="5" y="5" width="14" height="14" rx="2" />'),
  rename: svg('<path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3" stroke-linejoin="round" />'),
  add: svg('<path d="M12 5v14M5 12h14" />'),
  folder: svg('<path d="M3 7h6l2 2h10v9H3zM12 12v4M10 14h4" stroke-linejoin="round" />'),
  remove: svg('<path d="M6 6l12 12M18 6L6 18" />'),
} as const;
