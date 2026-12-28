import type { ChangeDesc } from "@codemirror/state";
import { library } from "./library";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  createElement,
  PanelLeft,
  FilePlus,
  FolderOpen,
  Save,
  SaveAll,
  ImageUp,
  ChevronDown,
  Images,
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
  open: (
    path: string,
    line?: number,
    newTab?: boolean,
    recent?: boolean,
  ) => void,
  moved: (old: string, path: string) => Promise<void>,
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
    images: ChevronDown,
    "upload-all": Images,
    find: Search,
    mode: CodeXml,
    folder: FolderOpen,
    reload: RefreshCw,
  })) {
    const button = get(id);
    button.prepend(createElement(icon));
    if (button.title)
      button.setAttribute("aria-label", button.title.split(" Ctrl")[0]);
  }
  const panel = get("panel"),
    narrow = matchMedia("(max-width: 720px)");
  const splitter = get("splitter");
  const resize = (width: number) =>
    panel.style.setProperty("--panel-width", width + "px");
  let offset = 0;
  splitter.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    offset = panel.offsetWidth - e.clientX;
    splitter.setPointerCapture(e.pointerId);
  };
  splitter.onpointermove = (e) => {
    if (splitter.hasPointerCapture(e.pointerId)) resize(e.clientX + offset);
  };
  splitter.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    resize(panel.offsetWidth + (e.key === "ArrowLeft" ? -16 : 16));
  };
  new ResizeObserver(() => {
    splitter.setAttribute(
      "aria-valuenow",
      String(Math.round((panel.offsetWidth / innerWidth) * 100)),
    );
  }).observe(panel);
  let expandedPanel = !narrow.matches;
  const show = () => {
    panel.hidden =
      !expandedPanel || (get("tree").hidden && get("outline").hidden);
    get("sidebar").setAttribute("aria-expanded", String(!panel.hidden));
  };
  const setExpanded = (expanded: boolean) => {
    expandedPanel = expanded;
    show();
  };
  narrow.onchange = () => setExpanded(!narrow.matches);
  function tab(files: boolean) {
    get("tree").hidden = !files;
    get("headings").hidden = files || get("outline").hidden;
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
      if (
        !get("outline").hidden &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight")
      ) {
        const other = get(id === "files" ? "outline" : "files");
        other.click();
        other.focus();
      }
    };
  }
  document.querySelector("main")!.addEventListener("pointerdown", () => {
    if (narrow.matches) setExpanded(false);
  });
  const root = get("entries");
  const tools = library(
    open,
    () => {
      tab(true);
      setExpanded(true);
    },
    moved,
    fail,
  );
  let watched = "",
    timer = 0;
  get("quick").onclick = () => void tools.search(false);
  get("full-search").onclick = () => void tools.search(true);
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
      row.oncontextmenu = (e) =>
        tools.menu(e, entry.path, entry.directory, false);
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
        row.onclick = (event) => {
          if (entry.path !== file)
            open(entry.path, 0, event.ctrlKey || event.metaKey);
          if (narrow.matches) setExpanded(false);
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
      root.oncontextmenu = (e) => tools.menu(e, dir.path, true, true);
      get("folder").oncontextmenu = root.oncontextmenu;
      if (pick) await invoke("recent", { remember: true });
      if (watched !== dir.path) {
        const channel = new Channel<string | null>((error) => {
          if (error) return fail(error);
          window.clearTimeout(timer);
          if (!get("tree").hidden)
            timer = window.setTimeout(() => void refresh(), 180);
        });
        await invoke("watch_tree", { channel });
        watched = dir.path;
      }
    } catch (e) {
      fail(String(e));
    }
  }
  get("folder").onclick = () => void refresh(true);
  get("reload").onclick = () => void refresh();
  const list = get("headings");
  let headings: Heading[] = [];
  let labels: HTMLButtonElement[] = [];
  let collapsed = new Set<number>();
  let cursor = 0;

  function highlight(pos: number) {
    cursor = pos;
    let i = headings.length - 1;
    while (i >= 0 && headings[i].pos > pos) i--;
    while (i >= 0 && labels[i].closest("[hidden].outline-children")) i--;
    const active = labels[i];
    const old = list.querySelector("[aria-current]");
    if (old === active) return;
    old?.removeAttribute("aria-current");
    active?.setAttribute("aria-current", "location");
    if (active && !list.hidden && !panel.hidden)
      active.scrollIntoView({ block: "nearest" });
  }

  function outlineRow(h: Heading, parent: HTMLElement, hasChildren: boolean) {
    const row = document.createElement("div");
    row.className = "outline-row level-" + h.level;
    const label = document.createElement("button");
    label.className = "outline-label";
    label.textContent = label.title = h.text;
    label.onclick = () => {
      jump(h.pos);
      if (narrow.matches) setExpanded(false);
    };
    row.append(label);
    labels.push(label);
    parent.append(row);
    if (!hasChildren) return;
    const toggle = document.createElement("button");
    toggle.className = "fold";
    toggle.append(createElement(ChevronRight));
    row.prepend(toggle);
    const group = document.createElement("div");
    group.className = "outline-children";
    parent.append(group);
    function showChildren(show: boolean) {
      group.hidden = !show;
      toggle.setAttribute("aria-expanded", String(show));
      toggle.setAttribute("aria-label", (show ? "折叠" : "展开") + h.text);
    }
    showChildren(!collapsed.has(h.pos));
    toggle.onclick = () => {
      if (group.hidden) collapsed.delete(h.pos);
      else collapsed.add(h.pos);
      showChildren(group.hidden);
      highlight(cursor);
    };
    return group;
  }

  return {
    search: tools.search,
    collapsed: () => Array.from(collapsed),
    toggle() {
      const opening = panel.hidden;
      if (opening && !headings.length) tab(true);
      setExpanded(opening);
    },
    current(path: string) {
      file = path;
      if (!get("tree").hidden) void refresh();
    },
    highlight,
    update(
      items: Heading[],
      pos: number,
      changes?: ChangeDesc,
      folds: number[] = [],
    ) {
      const previous = new Set<number>(folds);
      if (changes)
        for (const at of collapsed) previous.add(changes.mapPos(at, 1));
      collapsed = new Set();
      headings = items;
      labels = [];
      list.replaceChildren();
      get("outline").hidden = !items.length;
      list.hidden = !items.length || !get("tree").hidden;
      show();
      const stack = [{ level: 0, group: list }];
      for (const [i, h] of items.entries()) {
        while (stack.at(-1)!.level >= h.level) stack.pop();
        const children = items[i + 1]?.level > h.level;
        if (children && previous.has(h.pos)) collapsed.add(h.pos);
        const group = outlineRow(h, stack.at(-1)!.group, children);
        if (group) stack.push({ level: h.level, group });
      }
      highlight(pos);
    },
  };
}
