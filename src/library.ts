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

export function library(
  open: Open,
  refresh: () => void,
  moved: (path: string, dest: string) => Promise<void>,
  fail: (e: string) => void,
) {
  const report = (e: unknown) => fail(String(e));
  async function search(full: boolean) {
    const box = dialog(full ? "文件夹全文搜索" : "快速打开");
    const input = box.appendChild(document.createElement("input"));
    input.placeholder = full ? "输入正文关键词" : "输入文件名或路径";
    const list = box.appendChild(document.createElement("div"));
    list.className = "results";
    let timer = 0,
      version = 0;
    const show = (label: string, action: () => void) =>
      list.append(
        button(label, () => {
          box.close();
          action();
        }),
      );
    async function query() {
      const current = ++version,
        q = input.value.trim();
      list.replaceChildren();
      if (full && !q) return;
      try {
        if (!q) {
          const recent = await invoke<Recent>("recent", { remember: false });
          if (current !== version) return;
          for (const path of recent.files)
            show("最近 · " + path, () => open(path, 0, false, true));
          for (const path of recent.folders)
            show(
              "目录 · " + path,
              () =>
                void invoke("recent_folder", { path })
                  .then(refresh)
                  .catch(report),
            );
        }
        const hits = await invoke<Hit[]>("search_notes", { query: q, full });
        if (current !== version) return;
        for (const hit of hits)
          show(
            hit.label +
              (hit.line ? " · " + hit.line + "   " + hit.snippet : ""),
            () => open(hit.path, hit.line),
          );
        if (!list.childElementCount) list.textContent = "没有匹配项";
        if (hits.length === 200) list.append("仅显示前 200 条，请缩小搜索范围");
      } catch (e) {
        if (current === version) list.append(String(e));
      }
    }
    input.oninput = () => {
      version++;
      list.replaceChildren();
      clearTimeout(timer);
      timer = window.setTimeout(query, 150);
    };
    box.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter" && e.target === input) {
        list.querySelector("button")?.click();
        return;
      }
      if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const entries = [input, ...list.querySelectorAll("button")];
      entries
        .at(
          (entries.indexOf(document.activeElement as HTMLInputElement) +
            (e.key === "ArrowDown" ? 1 : -1)) %
            entries.length,
        )
        ?.focus();
    };
    box.showModal();
    input.focus();
    await query();
  }
  function menu(
    event: MouseEvent,
    path: string,
    directory: boolean,
    root: boolean,
  ) {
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
  return { menu, search };
}
