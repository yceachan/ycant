import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  createElement,
  CodeXml,
  Copy,
  Menu,
  Minus,
  PanelLeft,
  Search,
  Square,
  X,
} from "lucide";
import { button } from "./controls";

const menus: Record<string, [string, string, string?][][]> = {
  文件: [
    [
      ["new", "新建文档", "Ctrl+N"],
      ["tab", "新建标签页", "Ctrl+T"],
      ["open", "打开文件…", "Ctrl+O"],
      ["workspace", "打开工作区…"],
      ["quick", "最近打开…", "Ctrl+P"],
    ],
    [
      ["save", "保存", "Ctrl+S"],
      ["as", "另存为…", "Ctrl+Shift+S"],
      ["autosave", "自动保存"],
    ],
    [
      ["history", "历史版本"],
      ["recover", "恢复草稿"],
    ],
    [
      ["export", "导出"],
      ["print", "打印…", "Ctrl+Shift+P"],
    ],
    [["close-tab", "关闭标签页", "Ctrl+W"]],
  ],
  编辑: [
    [
      ["undo", "撤销", "Ctrl+Z"],
      ["redo", "重做", "Ctrl+Shift+Z"],
    ],
    [
      ["cut", "剪切", "Ctrl+X"],
      ["copy", "复制", "Ctrl+C"],
      ["paste", "粘贴", "Ctrl+V"],
      ["select-all", "全选", "Ctrl+A"],
    ],
    [
      ["bold", "加粗", "Ctrl+B"],
      ["italic", "斜体", "Ctrl+I"],
      ["strike", "删除线", "Ctrl+Shift+X"],
      ["link", "插入链接", "Ctrl+K"],
    ],
  ],
  搜索: [
    [
      ["find", "查找", "Ctrl+F"],
      ["replace", "替换", "Ctrl+H"],
    ],
    [
      ["quick", "快速打开…", "Ctrl+P"],
      ["full-search", "工作区全文搜索", "Ctrl+Shift+F"],
    ],
  ],
  视图: [
    [
      ["sidebar", "切换侧栏", "Ctrl+Shift+L"],
      ["files", "文件树"],
      ["outline", "大纲"],
    ],
    [
      ["mode", "源码模式", "Ctrl+/"],
      ["reading", "阅读与排版…"],
    ],
    [
      ["focus", "专注模式", "F8"],
      ["fullscreen", "全屏", "F11"],
    ],
  ],
  工具: [
    [
      ["upload", "插入并上传图片…"],
      ["upload-all", "上传所有图片"],
    ],
    [["check-links", "检查图片与链接"]],
  ],
};
const get = (id: string) => document.getElementById(id)!;
export function titlebar(
  run: (action: string) => void,
  fail: (e: unknown) => void,
) {
  const groups = get("groups"),
    compact = matchMedia("(max-width: 640px)");
  function layout() {
    groups.popover = compact.matches ? "auto" : null;
  }
  layout();
  compact.onchange = layout;
  const heads: HTMLButtonElement[] = [];
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.key === "F8" ||
        event.key === "F11"
      )
        document
          .querySelector<HTMLElement>("header :popover-open")
          ?.hidePopover();
    },
    true,
  );
  function popup(trigger: HTMLButtonElement, nested = false) {
    const menu = trigger.parentElement!.appendChild(
      document.createElement("div"),
    );
    menu.className = "context-menu commands";
    menu.setAttribute("data-tauri-drag-region", "false");
    menu.popover = "auto";
    trigger.popoverTargetElement = menu;
    trigger.setAttribute("aria-haspopup", "true");
    menu.onbeforetoggle = (e) => {
      if (e.newState !== "open") return;
      const rect = trigger.getBoundingClientRect();
      const side = nested || compact.matches;
      menu.style.left =
        (side
          ? rect.right + 226 > innerWidth
            ? Math.max(4, rect.left - 220)
            : rect.right + 2
          : rect.left) + "px";
      menu.style.top =
        (side
          ? Math.max(4, Math.min(rect.top - 5, innerHeight - 100))
          : rect.bottom + 4) + "px";
      menu.style.maxHeight = "calc(100vh - " + menu.style.top + " - 6px)";
      const outline = menu.querySelector<HTMLButtonElement>(
        '[data-command="outline"]',
      );
      if (outline) {
        outline.disabled = get("outline").hidden;
        menu
          .querySelector('[data-command="mode"]')!
          .setAttribute(
            "aria-pressed",
            get("mode").getAttribute("aria-pressed")!,
          );
      }
    };
    trigger.onkeydown = (e) => {
      if (e.key === (nested ? "ArrowRight" : "ArrowDown")) {
        e.preventDefault();
        menu.showPopover();
        menu.querySelector("button")!.focus();
      }
    };
    menu.onkeydown = (e) => {
      if (e.defaultPrevented) return;
      const items = [
        ...menu.querySelectorAll<HTMLButtonElement>(":scope > button:enabled"),
      ];
      const n = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        items[
          (n + items.length + (e.key === "ArrowDown" ? 1 : -1)) % items.length
        ].focus();
      } else if (e.key === "Escape" || (nested && e.key === "ArrowLeft")) {
        menu.hidePopover();
        trigger.focus();
      } else if (!nested && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const next =
          heads[
            (heads.indexOf(trigger) +
              heads.length +
              (e.key === "ArrowRight" ? 1 : -1)) %
              heads.length
          ];
        (next.popoverTargetElement as HTMLElement).showPopover();
        next.popoverTargetElement!.querySelector("button")!.focus();
      } else return;
      e.preventDefault();
    };
    return menu;
  }
  for (const [name, sections] of Object.entries(menus)) {
    const head = groups.appendChild(document.createElement("button"));
    head.textContent = name;
    heads.push(head);
    const menu = popup(head);
    head.onpointerenter = (e) => {
      if (
        e.pointerType === "mouse" &&
        groups.querySelector(".commands:popover-open")
      )
        menu.showPopover();
    };
    function add(
      host: HTMLElement,
      action: string,
      label: string,
      key?: string,
    ) {
      const item = host.appendChild(
        button(label, () => {
          if (action === "export") return;
          (compact.matches ? groups : menu).hidePopover();
          run(action);
        }),
      );
      item.dataset.command = action;
      if (["upload", "upload-all", "autosave"].includes(action))
        item.id = action;
      if (key)
        item.appendChild(document.createElement("kbd")).textContent = key;
      if (action === "export") {
        item.appendChild(document.createElement("span")).textContent = "›";
        const sub = popup(item, true);
        add(sub, "html", "导出 HTML…");
        add(sub, "pdf", "导出 PDF…");
      }
    }
    for (const section of sections) {
      if (menu.childElementCount) menu.append(document.createElement("hr"));
      for (const item of section) add(menu, ...item);
    }
  }
  for (const [id, icon] of Object.entries({
    "menu-toggle": Menu,
    sidebar: PanelLeft,
    find: Search,
    mode: CodeXml,
    minimize: Minus,
    maximize: Square,
    quit: X,
  })) {
    const el = get(id);
    el.append(createElement(icon));
    el.setAttribute("aria-label", el.title.split(" Ctrl")[0]);
  }
  for (const id of ["sidebar", "find", "mode", "quit"]) {
    const el = get(id);
    el.onmousedown = (e) => e.preventDefault();
    el.onclick = () => run(id === "quit" ? "close" : id);
  }
  if (!isTauri()) return;
  const win = getCurrentWindow(),
    max = get("maximize");
  get("caption").hidden = false;
  get("minimize").onclick = () => void win.minimize().catch(fail);
  max.onclick = () => void win.toggleMaximize().catch(fail);
  const sync = () =>
    win
      .isMaximized()
      .then((on) => {
        max.title = on ? "还原" : "最大化";
        max.setAttribute("aria-label", max.title);
        max.replaceChildren(createElement(on ? Copy : Square));
      })
      .catch(fail);
  void sync();
  void win.onResized(sync).catch(fail);
}
