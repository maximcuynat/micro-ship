// Application de bureau : une fenêtre qui affiche le site construit par Vite (dossier dist).
const { app, BrowserWindow, Menu } = require("electron");
const path = require("node:path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    title: "MicroShip",
    backgroundColor: "#12161c",
    webPreferences: {
      // La page n'a besoin d'aucun accès au système : elle reste isolée comme dans un navigateur.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // La page ne quitte jamais l'application et n'ouvre aucune autre fenêtre.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());

  win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

// Pas de menu Édition : ses raccourcis (copier, coller, annuler, tout sélectionner)
// prendraient la place de ceux du circuit, que la page gère elle-même.
function buildMenu() {
  const template = [{ role: "viewMenu" }, { role: "windowMenu" }];
  if (process.platform === "darwin") template.unshift({ role: "appMenu" });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
