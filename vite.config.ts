import { defineConfig } from "vite";

export default defineConfig({
  // Chemins relatifs : le site fonctionne aussi bien à la racine que sous
  // https://<compte>.github.io/<dépôt>/ (GitHub Pages).
  base: "./",
});
