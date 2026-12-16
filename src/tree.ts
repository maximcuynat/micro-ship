// Panneau de gauche : l'arborescence des dossiers et des composants.
// Sans icône : un dossier est en gras avec le nombre de ses éléments, les actions sont dans
// un menu au clic droit.

import { ITEM_NAME_MAX, type Item, type Project } from "./project";

export interface TreeHost {
  project: () => Project;
  current: () => string;
  open: (id: string) => void;
  /** L'arborescence a été modifiée. */
  changed: () => void;
  /** Un composant est tiré au-dessus de la page, ou le geste est fini (null). */
  dragging: (at: { id: string; x: number; y: number } | null) => void;
  drop: (id: string, x: number, y: number) => void;
  /** ⌘/Ctrl S, depuis le menu du brouillon. */
  save: () => void;
  flash: (message: string) => void;
}

const DRAG_START = 5;

export function createTree(panel: HTMLElement, host: TreeHost) {
  const list = panel.querySelector<HTMLElement>(".items")!;
  const ghost = document.querySelector<HTMLElement>("#ghost")!;
  const collapsed = new Set<string>();
  let renaming: string | null = null;
  let menu: HTMLElement | null = null;
  /** ⌘/Ctrl A dans le panneau : tout est sélectionné, Suppr efface tout. */
  let all = false;

  const isDraft = (item: Item) => item.type === "component" && item.draft === true;

  const sorted = (parent: string | null) =>
    host
      .project()
      .items.filter((item) => item.parent === parent && !isDraft(item))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));

  function create(type: Item["type"], parent: string | null) {
    const project = host.project();
    if (parent) collapsed.delete(parent);
    const item = type === "folder" ? project.addFolder(parent) : project.addComponent(parent);
    host.changed();
    if (type === "component") host.open(item.id);
    renaming = item.id;
    render();
  }

  function remove(item: Item) {
    const refusal = host.project().removeItem(item.id);
    if (refusal) host.flash(refusal);
    else host.changed();
    render();
  }

  // ---------- Menu au clic droit ----------

  function closeMenu() {
    menu?.remove();
    menu = null;
  }

  type Entry = { label: string; run: (button: HTMLButtonElement) => void; keepOpen?: boolean };

  function openMenu(x: number, y: number, entries: Entry[]) {
    closeMenu();
    menu = document.createElement("div");
    menu.id = "menu";
    for (const entry of entries) {
      const button = document.createElement("button");
      button.className = "control";
      button.textContent = entry.label;
      button.addEventListener("click", () => {
        if (!entry.keepOpen) closeMenu();
        entry.run(button);
      });
      menu.append(button);
    }
    document.body.append(menu);
    // Le menu reste dans la fenêtre.
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, window.innerWidth - width - 16)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - height - 16)}px`;
  }

  function itemMenu(event: MouseEvent, item: Item) {
    event.preventDefault();
    const entries: Entry[] = [];
    if (isDraft(item)) entries.push({ label: "Enregistrer (⌘/Ctrl S)", run: host.save });
    else {
      if (item.type === "component") entries.push({ label: "Ouvrir", run: () => host.open(item.id) });
      if (item.type === "folder") {
        entries.push(
          { label: "Nouveau composant ici", run: () => create("component", item.id) },
          { label: "Nouveau dossier ici", run: () => create("folder", item.id) },
        );
      }
      entries.push({
        label: "Renommer",
        run: () => {
          renaming = item.id;
          render();
        },
      });
      // Rien de ce qu'on supprime ici ne s'annule : la suppression se confirme.
      entries.push({
        label: "Supprimer",
        keepOpen: true,
        run(button) {
          if (button.textContent === "Supprimer") button.textContent = "Confirmer la suppression";
          else {
            closeMenu();
            remove(item);
          }
        },
      });
    }
    openMenu(event.clientX, event.clientY, entries);
  }

  window.addEventListener("pointerdown", (event) => {
    if (menu && !menu.contains(event.target as Node)) closeMenu();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
  window.addEventListener("blur", closeMenu);

  // ---------- Tout sélectionner, tout effacer ----------

  function selectAll(next: boolean) {
    if (all === next) return;
    all = next;
    render();
  }

  /** Rien de ce qu'on efface ici ne s'annule : on demande confirmation. */
  function confirmClear(x: number, y: number) {
    openMenu(x, y, [
      {
        label: "Tout supprimer, brouillon compris",
        run() {
          all = false;
          host.project().clear();
          host.changed();
          render();
        },
      },
      { label: "Annuler", run: () => selectAll(false) },
    ]);
    menu!.querySelector("button")!.focus();
  }

  // Le panneau prend le clavier quand on clique dedans, et le rend dès qu'on clique ailleurs.
  panel.tabIndex = -1;
  panel.addEventListener("pointerdown", (event) => {
    if ((event.target as Element).closest("input")) return;
    selectAll(false);
    panel.focus();
  });
  window.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node;
      if (panel.contains(target) || menu?.contains(target)) return;
      panel.blur();
      selectAll(false);
    },
    true,
  );
  panel.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    const selectKey = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a";
    const deleteKey = all && (event.key === "Delete" || event.key === "Backspace");
    const cancelKey = all && event.key === "Escape";
    if (!selectKey && !deleteKey && !cancelKey) return;
    // Ces touches ne doivent pas agir aussi sur le circuit.
    event.preventDefault();
    event.stopPropagation();
    if (selectKey) selectAll(true);
    else if (deleteKey) {
      const { right, top } = panel.getBoundingClientRect();
      confirmClear(right + 8, top);
    } else {
      closeMenu();
      selectAll(false);
    }
  });

  // ---------- Lignes ----------

  function nameField(item: Item) {
    const input = document.createElement("input");
    input.value = item.name;
    input.maxLength = ITEM_NAME_MAX;
    input.spellcheck = false;
    let done = false;
    const end = (keep: boolean) => {
      if (done) return;
      done = true;
      renaming = null;
      if (keep && host.project().renameItem(item.id, input.value)) host.changed();
      render();
    };
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") end(true);
      else if (event.key === "Escape") end(false);
    });
    input.addEventListener("blur", () => end(true));
    window.setTimeout(() => {
      input.focus();
      input.select();
    });
    return input;
  }

  function row(item: Item, depth: number) {
    const element = document.createElement("div");
    element.className = `row control ${item.type}${isDraft(item) ? " draft" : ""}`;
    element.dataset.id = item.id;
    element.style.paddingLeft = `${8 + depth * 16}px`;
    if (item.id === host.current()) element.setAttribute("aria-current", "true");
    if (all) element.setAttribute("aria-selected", "true");

    if (renaming === item.id) element.append(nameField(item));
    else {
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = item.name;
      element.append(name);
    }
    if (item.type === "folder") {
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = String(host.project().items.filter((other) => other.parent === item.id).length);
      element.append(count);
    }
    element.addEventListener("pointerdown", (event) => press(event, item));
    element.addEventListener("contextmenu", (event) => itemMenu(event, item));
    return element;
  }

  function render() {
    const rows: HTMLElement[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const item of sorted(parent)) {
        rows.push(row(item, depth));
        if (item.type === "folder" && !collapsed.has(item.id)) walk(item.id, depth + 1);
      }
    };
    const draft = host.project().items.find(isDraft);
    if (draft) rows.push(row(draft, 0));
    walk(null, 0);
    list.replaceChildren(...rows);
  }

  /** Un clic ouvre ; un glisser range dans un dossier ou pose sur le canvas. */
  function press(event: PointerEvent, item: Item) {
    if (event.button !== 0 || (event.target as Element).closest("input")) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY };
    let dragging = false;
    const fixed = isDraft(item);
    const move = (e: PointerEvent) => {
      if (fixed) return;
      if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_START) return;
      dragging = true;
      ghost.hidden = false;
      ghost.textContent = item.name;
      ghost.style.left = `${e.clientX + 12}px`;
      ghost.style.top = `${e.clientY + 12}px`;
      if (item.type === "component") host.dragging({ id: item.id, x: e.clientX, y: e.clientY });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      ghost.hidden = true;
      host.dragging(null);
    };
    const up = (e: PointerEvent) => {
      stop();
      if (!dragging) {
        if (item.type === "component") host.open(item.id);
        else if (!collapsed.delete(item.id)) collapsed.add(item.id);
        render();
        return;
      }
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (under && panel.contains(under)) {
        // Sur un dossier : dedans. Sur un composant : à côté. Ailleurs dans le panneau : à la racine.
        const id = under.closest<HTMLElement>(".row")?.dataset.id;
        const over = host.project().items.find((other) => other.id === id);
        const parent = !over ? null : over.type === "folder" ? over.id : over.parent;
        if (host.project().moveItem(item.id, parent)) {
          if (parent) collapsed.delete(parent);
          host.changed();
          render();
        }
      } else if (item.type === "component") host.drop(item.id, e.clientX, e.clientY);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
  }

  panel.querySelector("#new-component")!.addEventListener("click", () => create("component", null));
  panel.querySelector("#new-folder")!.addEventListener("click", () => create("folder", null));
  list.addEventListener("contextmenu", (event) => {
    if (event.target !== list) return;
    event.preventDefault();
    openMenu(event.clientX, event.clientY, [
      { label: "Nouveau composant", run: () => create("component", null) },
      { label: "Nouveau dossier", run: () => create("folder", null) },
      { label: "Tout supprimer…", run: () => confirmClear(event.clientX, event.clientY) },
    ]);
  });

  return {
    render,
    /** Ouvre la saisie du nom sur une ligne. */
    rename(id: string) {
      renaming = id;
      render();
    },
  };
}
