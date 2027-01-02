import { createElement, Folder, FileText } from "lucide";
import { invoke } from "@tauri-apps/api/core";
import { button, choose, context, dialog, promptText } from "./controls";

type Hit = { path: string; label: string; line: number; snippet: string };
type Open = (
  path: string,
  line?: number,
  newTab?: boolean,
  recent?: boolean,
) => void;
type Recent = { files: string[]; folders: string[] };

export function displayPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

function highlight(el: HTMLElement, text: string, q: string) {
  const start = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (start < 0) {
    el.textContent = text;
    return;
  }
  el.append(text.slice(0, start));
  el.appendChild(document.createElement("mark")).textContent = text.slice(
    start,
    start + q.length,
  );
  el.append(text.slice(start + q.length));
}

function resultList(
  input: HTMLInputElement,
  list: HTMLElement,
  load: (q: string) => Promise<HTMLElement[]>,
) {
  let version = 0,
    timer = 0;
  function select(item?: HTMLButtonElement) {
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    item?.setAttribute("aria-current", "true");
    item?.scrollIntoView({ block: "nearest" });
  }
  async function query() {
    const request = ++version;
    const q = input.value.trim();
    try {
      const entries = await load(q);
      if (request !== version) return;
      list.replaceChildren(...entries);
      if (!entries.length) list.textContent = "没有匹配项";
      list.scrollTop = 0;
      list.querySelector("button")?.setAttribute("aria-current", "true");
    } catch (e) {
      if (request === version) list.textContent = String(e);
    }
  }
  input.oninput = () => {
    version++;
    list.replaceChildren();
    clearTimeout(timer);
    timer = window.setTimeout(query, 150);
  };
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    const active = list.querySelector<HTMLButtonElement>(
      "button[aria-current]",
    );
    if (e.key === "Enter") {
      e.preventDefault();
      active?.click();
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const items = [...list.querySelectorAll<HTMLButtonElement>("button")];
    if (!items.length) return;
    const index = active ? items.indexOf(active) : -1;
    select(items.at((index + (e.key === "ArrowDown" ? 1 : -1)) % items.length));
  };
  list.onclick = (e) => {
    const item = (e.target as Element).closest("button");
    if (item) select(item);
  };
  return query;
}

function heading(text: string) {
  const h = document.createElement("div");
  h.className = "result-heading";
  h.textContent = text;
  return h;
}
const limit = "仅显示前 200 条，请缩小搜索范围";

export function library(
  open: Open,
  refresh: () => void,
  moved: (path: string, dest: string) => Promise<void>,
  fail: (e: string) => void,
  workspaceActions: Record<string, () => void>,
) {
  const report = (e: unknown) => fail(String(e));
  function quick() {
    const box = dialog("快速打开");
    box.className = "quick-open";
    const input = box.appendChild(document.createElement("input"));
    input.placeholder = "输入文件名或路径";
    input.setAttribute("aria-label", input.placeholder);
    const list = box.appendChild(document.createElement("div"));
    list.className = "results";
    const recent = invoke<Recent>("recent", { remember: false });
    const query = resultList(input, list, async (q) => {
      const rows: HTMLElement[] = [];
      const shown = new Set<string>();
      function add(
        path: string,
        label: string,
        folder = false,
        remembered = false,
      ) {
        const item = button("", () => {
          box.close();
          if (folder)
            void invoke("recent_folder", { path }).then(refresh).catch(report);
          else open(path, 0, false, remembered);
        });
        item.title = displayPath(path);
        const split = Math.max(label.lastIndexOf("/"), label.lastIndexOf("\\"));
        item.append(createElement(folder ? Folder : FileText));
        const name = item.appendChild(document.createElement("span"));
        highlight(name, label.slice(split + 1) || label, q);
        if (split > 0)
          highlight(
            item.appendChild(document.createElement("small")),
            label.slice(0, split),
            q,
          );
        rows.push(item);
      }
      const { files, folders } = await recent;
      for (const [paths, title] of [
        [files, "最近打开"],
        [folders, "最近工作区"],
      ] as const) {
        const matches = paths.filter((path) =>
          displayPath(path).toLowerCase().includes(q.toLowerCase()),
        );
        if (matches.length) rows.push(heading(title));
        for (const path of matches) {
          shown.add(path);
          add(path, displayPath(path), paths === folders, true);
        }
      }
      const hits = await invoke<Hit[]>("search_notes", {
        query: q,
        full: false,
      });
      const others = hits.filter((hit) => !shown.has(hit.path));
      if (others.length) rows.push(heading("工作区文件"));
      for (const hit of others) add(hit.path, hit.label);
      if (hits.length === 200) rows.push(heading(limit));
      return rows;
    });
    box.showModal();
    input.focus();
    void query();
  }
  const panel = document.getElementById("workspace-search")!;
  const input = panel.querySelector("input")!;
  const results = panel.querySelector<HTMLElement>(".results")!;
  const query = resultList(input, results, async (q) => {
    if (!q) return [heading("输入关键词搜索工作区内的笔记")];
    const hits = await invoke<Hit[]>("search_notes", { query: q, full: true });
    const rows: HTMLElement[] = [];
    let last = "";
    for (const hit of hits) {
      if (hit.path !== last) {
        const group = heading(hit.label);
        group.title = displayPath(hit.path);
        rows.push(group);
        last = hit.path;
      }
      const item = button("", () => open(hit.path, hit.line));
      item.appendChild(document.createElement("small")).textContent = String(
        hit.line,
      );
      highlight(
        item.appendChild(document.createElement("span")),
        hit.snippet,
        q,
      );
      rows.push(item);
    }
    if (hits.length === 200) rows.push(heading(limit));
    return rows;
  });
  function search() {
    input.focus();
    input.select();
    void query();
  }
  function menu(
    event: MouseEvent,
    path: string,
    directory: boolean,
    root: boolean,
  ) {
    if (!path) return context(event, workspaceActions);
    const name = path.split(/[\\/]/).at(-1)!;
    async function manage(action: string) {
      try {
        let value: string | undefined = "";
        if (action === "create")
          value = await promptText("新建笔记", "未命名.md");
        if (action === "rename") value = await promptText("重命名", name);
        if (action === "move")
          value = await promptText("移到工作目录下的文件夹", ".");
        if (
          action === "delete" &&
          (await choose("将 " + name + " 移至 .ycant-trash？", [
            "取消",
            "移至回收目录",
          ])) !== "移至回收目录"
        )
          return;
        if (value === undefined) return;
        const dest = await invoke<string>("manage_entry", {
          action,
          path,
          name: value,
        });
        if (action === "move" || action === "rename") await moved(path, dest);
        if (action === "create") open(dest, 0, true);
        refresh();
      } catch (e) {
        report(e);
      }
    }
    context(event, {
      ...workspaceActions,
      ...(!directory ? { 在新标签打开: () => open(path, 0, true) } : {}),
      新建笔记: () => manage("create"),
      ...(!root
        ? {
            重命名: () => manage("rename"),
            移动: () => manage("move"),
            删除: () => manage("delete"),
          }
        : {}),
      复制路径: () => navigator.clipboard.writeText(path).catch(report),
      打开所在目录: () => manage("reveal"),
    });
  }
  return { menu, quick, search, refreshSearch: query };
}
