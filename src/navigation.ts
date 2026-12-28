import { invoke } from "@tauri-apps/api/core";
import {
  createElement,
  PanelLeft,
  FilePlus,
  FolderOpen,
  Save,
  SaveAll,
  ImageUp,
  Undo2,
  Redo2,
  Search,
  CodeXml,
  RefreshCw,
  FileText,
  ChevronRight,
  Folder,
} from "lucide";

export type Heading = { level: number; text: string; pos: number };
type Directory = {
  path: string;
  entries: { path: string; name: string; directory: boolean }[];
};
const get = (id: string) => document.getElementById(id)!;

export function navigation(
  open: (path: string) => void,
  jump: (pos: number) => void,
  fail: (message: string) => void,
) {
  for (const [id, icon] of Object.entries({
    sidebar: PanelLeft,
    new: FilePlus,
    open: FolderOpen,
    save: Save,
    as: SaveAll,
    undo: Undo2,
    redo: Redo2,
    upload: ImageUp,
    find: Search,
    mode: CodeXml,
    folder: FolderOpen,
    reload: RefreshCw,
  })) {
    const button = get(id);
    button.prepend(createElement(icon));
    button.setAttribute("aria-label", button.title.split(" Ctrl")[0]);
  }
  const panel = get("panel"),
    narrow = matchMedia("(max-width: 720px)");
  const show = (visible: boolean) => {
    panel.hidden = !visible;
    get("sidebar").setAttribute("aria-expanded", String(visible));
  };
  show(!narrow.matches);
  narrow.onchange = () => show(!narrow.matches);
  function tab(files: boolean) {
    get("tree").hidden = !files;
    get("headings").hidden = files;
    for (const id of ["files", "outline"]) {
      const button = get(id),
        active = (id === "files") === files;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (files) void refresh();
  }
  tab(false);
  for (const id of ["files", "outline"]) {
    get(id).onmousedown = (event) => event.preventDefault();
    get(id).onclick = () => tab(id === "files");
    get(id).onkeydown = (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const other = get(id === "files" ? "outline" : "files");
        other.click();
        other.focus();
      }
    };
  }
  document.querySelector("main")!.addEventListener("pointerdown", () => {
    if (narrow.matches) show(false);
  });
  const root = get("entries");
  let file = "",
    revision = 0;
  const expanded = new Set<string>();
  function populate(host: HTMLElement, dir: Directory) {
    host.replaceChildren();
    if (!dir.entries.length) host.textContent = "此目录没有笔记";
    for (const entry of dir.entries) {
      const row = document.createElement("button"),
        label = document.createElement("span");
      label.textContent = entry.name;
      row.title = entry.name;
      row.append(createElement(entry.directory ? Folder : FileText), label);
      host.append(row);
      if (entry.directory) {
        const children = document.createElement("div");
        children.hidden = true;
        host.append(children);
        row.prepend(createElement(ChevronRight));
        row.setAttribute("aria-expanded", "false");
        row.onclick = async () => {
          const opening = children.hidden;
          row.setAttribute("aria-expanded", String(opening));
          children.hidden = !opening;
          if (!opening) {
            expanded.delete(entry.path);
            return;
          }
          expanded.add(entry.path);
          try {
            const sub = await invoke<Directory>("folder", {
              path: entry.path,
              pick: false,
            });
            if (children.isConnected && !children.hidden)
              populate(children, sub);
          } catch (e) {
            children.textContent = String(e);
          }
        };
        if (expanded.has(entry.path)) row.click();
      } else {
        row.className = "note";
        if (entry.path === file) row.setAttribute("aria-current", "page");
        row.onclick = () => {
          if (entry.path !== file) open(entry.path);
          if (narrow.matches) show(false);
        };
      }
    }
  }
  async function refresh(pick = false) {
    const request = ++revision;
    try {
      const dir = await invoke<Directory | null>("folder", {
        pick,
        path: null,
      });
      if (request !== revision || !dir) return;
      if (pick) expanded.clear();
      get("folder").querySelector("span")!.textContent =
        dir.path.split(/[\\/]/).at(-1) || dir.path;
      get("folder").title = "打开文件夹 · " + dir.path;
      populate(root, dir);
    } catch (e) {
      fail(String(e));
    }
  }
  get("folder").onclick = () => void refresh(true);
  get("reload").onclick = () => void refresh();
  let headings: Heading[] = [];
  const list = get("headings");
  function highlight(pos: number) {
    let i = headings.length - 1;
    while (i >= 0 && headings[i].pos > pos) i--;
    const active = list.children[i];
    const old = list.querySelector("[aria-current]");
    if (old === active) return;
    old?.removeAttribute("aria-current");
    active?.setAttribute("aria-current", "location");
    if (active && !list.hidden && !panel.hidden)
      active.scrollIntoView({ block: "nearest" });
  }
  return {
    toggle() {
      show(panel.hidden);
    },
    current(path: string) {
      file = path;
      if (!get("tree").hidden) void refresh();
    },
    highlight,
    update(items: Heading[], pos: number) {
      headings = items;
      list.replaceChildren();
      if (!items.length) list.textContent = "暂无标题";
      for (const h of items) {
        const row = document.createElement("button");
        row.style.paddingLeft = 12 + (h.level - 1) * 14 + "px";
        row.className = "level-" + h.level;
        row.textContent = row.title = h.text;
        row.onclick = () => {
          jump(h.pos);
          if (narrow.matches) show(false);
        };
        list.append(row);
      }
      highlight(pos);
    },
  };
}
