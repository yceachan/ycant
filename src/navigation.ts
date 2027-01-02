import type { ChangeDesc } from "@codemirror/state";
import { displayPath, library } from "./library";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  createElement,
  X,
  FolderOpen,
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
    pick: FolderOpen,
    "exit-search": X,
    folder: FolderOpen,
    reload: RefreshCw,
  })) {
    const button = get(id);
    button.prepend(createElement(icon));
    if (button.title)
      button.setAttribute("aria-label", button.title.split(" Ctrl")[0]);
  }
  const searchPanel = get("workspace-search"),
    tabs = document.querySelector<HTMLElement>('#panel [role="tablist"]')!;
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
      !expandedPanel ||
      (searchPanel.hidden && get("tree").hidden && get("outline").hidden);
    get("sidebar").setAttribute("aria-expanded", String(!panel.hidden));
  };
  const setExpanded = (expanded: boolean) => {
    expandedPanel = expanded;
    show();
  };
  narrow.onchange = () => setExpanded(!narrow.matches);
  function tab(files: boolean, reload = true) {
    tabs.hidden = false;
    searchPanel.hidden = true;
    get("tree").hidden = !files;
    get("headings").hidden = files || get("outline").hidden;
    for (const id of ["files", "outline"]) {
      const button = get(id),
        active = (id === "files") === files;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    if (files && reload) void refresh();
    show();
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
  function dismissOverlay() {
    if (narrow.matches) setExpanded(false);
  }
  document
    .querySelector("main")!
    .addEventListener("pointerdown", dismissOverlay);
  const root = get("entries");
  const tools = library(
    (path, line, newTab, recent) => {
      dismissOverlay();
      open(path, line, newTab, recent);
    },
    () => {
      tab(true);
      setExpanded(true);
    },
    moved,
    fail,
    {
      "打开工作区…": pick,
      "快速打开\tCtrl+P": () => tools.quick(),
      "工作区全文搜索\tCtrl+Shift+F": search,
    },
  );
  let workspace = "",
    watched = "",
    timer = 0;
  get("quick").onclick = tools.quick;
  get("tree").oncontextmenu = (e) => tools.menu(e, workspace, true, true);
  async function pick() {
    if (await refresh(true)) {
      tab(true, false);
      setExpanded(true);
    }
  }
  async function search() {
    const dir = await refresh();
    if (dir === null) {
      if (!(await refresh(true))) return;
    } else if (!dir) return;
    tabs.hidden = true;
    get("tree").hidden = get("headings").hidden = true;
    searchPanel.hidden = false;
    setExpanded(true);
    tools.search();
  }
  get("exit-search").onclick = () => tab(true);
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
          dismissOverlay();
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
      if (request !== revision) return;
      if (!dir) return null;
      if (workspace !== dir.path) {
        expanded.clear();
        workspace = dir.path;
        if (!searchPanel.hidden) void tools.refreshSearch();
      }
      get("empty-tree").hidden = true;
      get("folder").parentElement!.hidden = false;
      get("folder").querySelector("span")!.textContent =
        dir.path.split(/[\\/]/).at(-1) || dir.path;
      get("folder").title = "打开工作区 · " + displayPath(dir.path);
      populate(root, dir);
      if (pick)
        await invoke("recent", { remember: true }).catch((e) =>
          fail(String(e)),
        );
      if (watched !== dir.path) {
        const channel = new Channel<string | null>((error) => {
          if (error) return fail(error);
          window.clearTimeout(timer);
          if (!get("tree").hidden)
            timer = window.setTimeout(() => void refresh(), 180);
        });
        try {
          await invoke("watch_tree", { channel });
          watched = dir.path;
        } catch (e) {
          fail(String(e));
        }
      }
      return dir;
    } catch (e) {
      fail(String(e));
    }
  }
  get("pick").onclick = get("folder").onclick = pick;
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
      dismissOverlay();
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
    dismissOverlay,
    quick: tools.quick,
    search,
    pick,
    show(id: string) {
      tab(id === "files");
      setExpanded(true);
    },
    collapsed: () => Array.from(collapsed),
    toggle() {
      const opening = panel.hidden;
      if (opening && !headings.length && searchPanel.hidden) tab(true);
      setExpanded(opening);
    },
    current(path: string) {
      file = path;
      if (!get("tree").hidden || !searchPanel.hidden) void refresh();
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
      list.hidden = !items.length || !get("tree").hidden || !searchPanel.hidden;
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
