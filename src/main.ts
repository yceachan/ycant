import { EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder,
  drawSelection,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo,
  redo,
  indentWithTab,
} from "@codemirror/commands";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { navigation } from "./navigation";
import { frontMatter } from "./markdown";
import { Source } from "./document";
import { preview, toggle } from "./preview";
import "katex/dist/katex.min.css";
import "./style.css";

const get = (id: string) => document.getElementById(id)!;
type Note = { path: string; text: string };
let file = "",
  saved = "",
  source: Source,
  view: EditorView,
  rendering: ReturnType<typeof preview>,
  plain = false,
  busy = false;
const nav = navigation(
  (path) => void run("entry", path),
  (pos) => {
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }),
    });
    view.focus();
  },
  (e) => status(e, true),
);
let uploadAnchor: number | undefined;
const dirty = () => source.text !== saved;
function status(message = "", failed = false) {
  const title = file.split(/[\\/]/).at(-1) || "未命名";
  document.title = (dirty() ? "● " : "") + title + " — ycant";
  get("name").textContent = (dirty() ? "● " : "") + title;
  get("name").title = file;
  get("status").textContent =
    message || (dirty() ? "尚未保存" : file ? "已保存" : "新文档");
  get("status").classList.toggle("error", failed);
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.head);
  get("count").textContent =
    "第 " + line.number + " 行   ·   " + doc.length + " 字符";
}
function load(note: Note = { path: "", text: "" }) {
  rendering?.destroy();
  view?.destroy();
  file = note.path;
  saved = note.text;
  source = new Source(saved);
  plain = false;
  get("mode").setAttribute("aria-pressed", "false");
  rendering = preview();
  const header = frontMatter(source.initial);
  const anchor = header
    ? Math.min(header.length + 1, source.initial.length)
    : 0;
  view = new EditorView({
    parent: document.querySelector("main")!,
    state: EditorState.create({
      doc: source.initial,
      selection: { anchor },
      extensions: [
        history(),
        search({ top: true }),
        drawSelection(),
        placeholder("开始写作…"),
        EditorView.lineWrapping,
        keymap.of([
          ...historyKeymap,
          ...searchKeymap,
          ...rendering.keys,
          indentWithTab,
          ...defaultKeymap,
        ]),
        rendering.field,
        EditorView.domEventHandlers({
          paste(event) {
            const image = Array.from(event.clipboardData?.files ?? []).find(
              (f) => f.type.startsWith("image/"),
            );
            if (!image) return false;
            event.preventDefault();
            void upload(image);
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) source.update(tr);
          if (update.docChanged) {
            if (uploadAnchor !== undefined)
              uploadAnchor = update.changes.mapPos(uploadAnchor, 1);
            nav.update(
              rendering.headings(update.state.doc),
              update.state.selection.main.head,
              update.changes,
            );
          } else if (update.selectionSet)
            nav.highlight(update.state.selection.main.head);
          if (update.docChanged || update.selectionSet) status();
        }),
      ],
    }),
  });
  nav.current(file);
  nav.update(rendering.headings(view.state.doc), anchor);
  view.focus();
  status();
}
function mode() {
  plain = !plain;
  get("mode").setAttribute("aria-pressed", String(plain));
  view.dispatch({ effects: toggle.of(plain), scrollIntoView: true });
  view.focus();
}
async function discard() {
  return (
    !dirty() ||
    (await ask("文档有未保存的修改。放弃这些修改？", {
      title: "ycant",
      kind: "warning",
      okLabel: "放弃修改",
      cancelLabel: "继续编辑",
    }))
  );
}
async function upload(image?: File) {
  if (uploadAnchor !== undefined || busy) return;
  const target = view;
  uploadAnchor = view.state.selection.main.head;
  get("upload").setAttribute("disabled", "");
  try {
    if (
      image &&
      !(await ask("将剪贴板图片上传到 PicGo 配置的图床并插入文档？", {
        title: "上传图片",
        okLabel: "上传",
        cancelLabel: "取消",
      }))
    )
      return;
    if (target !== view) return;
    status("正在上传图片…");
    const args = image
      ? {
          image: Array.from(new Uint8Array(await image.arrayBuffer())),
          extension: image.type.slice(6),
        }
      : {};
    const address = await invoke<string | null>("upload_image", args);
    if (target !== view) return;
    if (address) {
      const url = new URL(address).href
        .replaceAll("(", "%28")
        .replaceAll(")", "%29");
      const insert = "![图片](" + url + ")";
      view.dispatch({
        changes: { from: uploadAnchor, insert },
        selection: { anchor: uploadAnchor + insert.length },
        scrollIntoView: true,
        userEvent: "input",
      });
    }
    status();
    view.focus();
  } catch (e) {
    if (target === view) status(String(e), true);
  } finally {
    uploadAnchor = undefined;
    get("upload").removeAttribute("disabled");
  }
}
async function run(action: string, path?: string) {
  if (action === "upload") return upload();
  if (action === "sidebar") {
    nav.toggle();
    return;
  }
  if (busy) return;
  busy = true;
  try {
    if (action === "entry" && (await discard())) {
      load(await invoke<Note>("open_entry", { path }));
    }
    if (action === "new" && (await discard())) {
      await invoke("new_note");
      load();
    }
    if (action === "startup" || (action === "open" && (await discard()))) {
      const note = await invoke<Note | null>("open_note", {
        startup: action === "startup",
      });
      if (note) load(note);
    }
    if (action === "as" || action === "save") {
      const text = source.text;
      const path = await invoke<string | null>("save_note", {
        text,
        saveAs: action === "as",
      });
      if (path) {
        if (file !== path) nav.current(path);
        file = path;
        saved = text;
        status();
      }
    }
    if (action === "mode") mode();
    if (action === "undo") undo(view);
    if (action === "redo") redo(view);
    if (action === "find") openSearchPanel(view);
    if (action === "close" && (await discard())) {
      rendering.destroy();
      await getCurrentWindow().destroy();
    }
  } catch (e) {
    status(String(e), true);
  } finally {
    busy = false;
  }
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "header button",
)) {
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = () => void run(button.id);
}
document.addEventListener(
  "keydown",
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.isComposing) return;
    const action = (
      {
        l: e.shiftKey ? "sidebar" : undefined,
        o: "open",
        s: e.shiftKey ? "as" : "save",
        n: "new",
        "/": "mode",
        f: "find",
      } as Record<string, string | undefined>
    )[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      e.stopPropagation();
      void run(action);
    }
  },
  true,
);
load();
if (isTauri()) {
  getCurrentWindow().onCloseRequested((event) => {
    event.preventDefault();
    void run("close");
  });
}
void run("startup");
