// Panneau de gauche : l'arborescence des dossiers et des composants.

import { ICONS } from "./icons";
import { addComponent, addFolder, ITEM_NAME_MAX, moveItem, removeItem, renameItem, type Item, type Project } from "./project";

export interface TreeHost {
  project: () => Project;
  current: () => string;
  open: (id: string) => void;
  /** L'arborescence a été modifiée. */
  changed: () => void;
  /** Un composant est tiré au-dessus de la page, ou le geste est fini (null). */
  dragging: (at: { id: string; x: number; y: number } | null) => void;
  drop: (id: string, x: number, y: number) => void;
  flash: (message: string) => void;
}

const DRAG_START = 5;

export function createTree(panel: HTMLElement, host: TreeHost) {
  const list = panel.querySelector<HTMLElement>(".items")!;
  const ghost = document.querySelector<HTMLElement>("#ghost")!;
  const collapsed = new Set<string>();
  let renaming: string | null = null;
  let confirming: string | null = null;

  const sorted = (parent: string | null) =>
    host
      .project()
      .items.filter((item) => item.parent === parent && !(item.type === "component" && item.draft))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));

  function button(icon: string, title: string, action: () => void) {
    const element = document.createElement("button");
    element.innerHTML = icon;
    element.title = title;
    element.setAttribute("aria-label", title);
    if (!icon.startsWith("<svg")) element.textContent = icon;
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      action();
    });
    return element;
  }

  function create(type: Item["type"], parent: string | null) {
    if (parent) collapsed.delete(parent);
    const item = type === "folder" ? addFolder(host.project(), parent) : addComponent(host.project(), parent);
    host.changed();
    if (type === "component") host.open(item.id);
    renaming = item.id;
    render();
  }

  function remove(item: Item) {
    // Deux clics : rien de ce qu'on supprime ici ne peut être annulé.
    if (confirming !== item.id) {
      confirming = item.id;
      render();
      return;
    }
    confirming = null;
    const refusal = removeItem(host.project(), item.id);
    if (refusal) host.flash(refusal);
    else host.changed();
    render();
  }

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
      if (keep && renameItem(host.project(), item.id, input.value)) host.changed();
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
    element.className = "row";
    element.dataset.id = item.id;
    element.style.paddingLeft = `${8 + depth * 16}px`;
    if (item.id === host.current()) element.setAttribute("aria-current", "true");

    const mark = document.createElement("span");
    mark.className = "mark";
    mark.innerHTML = item.type === "folder" ? (collapsed.has(item.id) ? ICONS.closed : ICONS.open) : ICONS.component;
    element.append(mark);

    if (renaming === item.id) element.append(nameField(item));
    else {
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = item.name;
      element.append(name);
    }

    const actions = document.createElement("span");
    actions.className = "actions";
    if (item.type === "folder") {
      actions.append(
        button(ICONS.add, "Nouveau composant dans ce dossier", () => create("component", item.id)),
        button(ICONS.folder, "Nouveau sous-dossier", () => create("folder", item.id)),
      );
    }
    actions.append(
      button(ICONS.rename, "Renommer", () => {
        renaming = item.id;
        render();
      }),
      button(confirming === item.id ? "Sûr ?" : ICONS.remove, "Supprimer", () => remove(item)),
    );
    // Le brouillon ne se renomme, ne se range et ne se supprime pas : on l'enregistre.
    if (item.type === "component" && item.draft) {
      actions.replaceChildren();
      element.title = "⌘/Ctrl S pour l'enregistrer";
      element.classList.add("draft");
    }
    element.append(actions);
    element.addEventListener("pointerdown", (event) => press(event, item));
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
    const draft = host.project().items.find((item) => item.type === "component" && item.draft);
    if (draft) rows.push(row(draft, 0));
    walk(null, 0);
    list.replaceChildren(...rows);
  }

  /** Un clic ouvre ; un glisser range dans un dossier ou pose sur le canvas. */
  function press(event: PointerEvent, item: Item) {
    if (event.button !== 0 || (event.target as Element).closest("button, input")) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY };
    let dragging = false;
    const fixed = item.type === "component" && item.draft;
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
        confirming = null;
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
        if (moveItem(host.project(), item.id, parent)) {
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

  return {
    render,
    /** Ouvre la saisie du nom sur une ligne. */
    rename(id: string) {
      renaming = id;
      render();
    },
  };
}
