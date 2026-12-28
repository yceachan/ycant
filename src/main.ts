import { EditorState } from "@codemirror/state";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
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
import { localImage } from "./links";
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
const pending = new Set<{ pos: number }>();
let uploadingAll = false;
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
        closeBrackets(),
        search({ top: true }),
        drawSelection(),
        placeholder("开始写作…"),
        EditorView.lineWrapping,
        keymap.of([
          ...historyKeymap,
          ...searchKeymap,
          ...closeBracketsKeymap,
          ...rendering.keys,
          indentWithTab,
          ...defaultKeymap,
        ]),
        rendering.field,
        rendering.editLinks,
        EditorView.domEventHandlers({
          paste(event) {
            return insertFiles(
              event.clipboardData,
              view.state.selection.main.head,
            );
          },
          dragover(event) {
            return Array.from(event.dataTransfer?.items ?? []).some(
              (item) => item.kind === "file" && item.type.startsWith("image/"),
            );
          },
          drop(event) {
            return insertFiles(
              event.dataTransfer,
              view.posAtCoords(event) ?? view.state.selection.main.head,
            );
          },
        }),
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) source.update(tr);
          if (update.docChanged) {
            for (const anchor of pending)
              anchor.pos = update.changes.mapPos(anchor.pos, 1);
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
function imageURL(address: string) {
  return new URL(address).href
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("'", "%27");
}
function insertFiles(data: DataTransfer | null, pos: number) {
  const files = Array.from(data?.files ?? []).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (!files.length) return false;
  void upload(pos, files);
  return true;
}
async function upload(pos: number, files?: File[]) {
  const target = view,
    anchor = { pos };
  pending.add(anchor);
  get("upload").setAttribute("disabled", "");
  try {
    for (const image of files ?? [undefined]) {
      status("正在上传图片…");
      const args = image
        ? {
            image: Array.from(new Uint8Array(await image.arrayBuffer())),
            extension: image.type.slice(6),
          }
        : {};
      if (target !== view) return;
      const address = await invoke<string | null>("upload_image", args);
      if (target !== view) return;
      if (address) {
        const insert = "![图片](" + imageURL(address) + ")";
        const follow = view.state.selection.main.head === anchor.pos;
        view.dispatch({
          changes: { from: anchor.pos, insert },
          selection: follow
            ? { anchor: anchor.pos + insert.length }
            : undefined,
          scrollIntoView: follow,
          userEvent: "input",
        });
      }
    }
    status();
  } catch (e) {
    if (target === view) status(String(e), true);
  } finally {
    pending.delete(anchor);
    if (!pending.size) get("upload").removeAttribute("disabled");
  }
}
function localImages() {
  const images = new Map<number, { from: number; to: number; name: string }>();
  for (const { image, url } of rendering.links()) {
    if (!image) continue;
    const name = view.state.sliceDoc(url.from, url.to);
    if (localImage(name)) images.set(url.from, { ...url, name });
  }
  return images.values();
}
async function uploadAll() {
  get("image-menu").hidePopover();
  if (uploadingAll || busy) return;
  const names = new Set(Array.from(localImages(), (image) => image.name));
  if (!names.size) return status("没有需要上传的本地图片");
  if (!file) return status("请先保存文档", true);
  const target = view,
    path = file;
  const uploaded = new Map<string, string>(),
    failed: string[] = [];
  uploadingAll = true;
  get("upload-all").setAttribute("disabled", "");
  try {
    for (const name of names) {
      status(
        `正在上传图片 ${uploaded.size + failed.length + 1}/${names.size}…`,
      );
      try {
        const address = await invoke<string>("upload_local_image", {
          name: decodeURIComponent(name),
        });
        uploaded.set(name, imageURL(address));
      } catch (e) {
        failed.push(name + " · " + String(e));
      }
      if (target !== view) return;
      if (path !== file) return status("文档路径已更改，已停止上传", true);
    }
    // Read fresh syntax ranges so edits made during upload are preserved.
    const changes = [];
    for (const { from, to, name } of localImages()) {
      const insert = uploaded.get(name);
      if (insert) changes.push({ from, to, insert });
    }
    if (changes.length) view.dispatch({ changes, userEvent: "input.upload" });
    status(
      `已上传 ${uploaded.size} 张，更新 ${changes.length} 处` +
        (failed.length
          ? `，${failed.length} 张失败 · ${failed.join("\n")}`
          : ""),
      !!failed.length,
    );
  } finally {
    uploadingAll = false;
    get("upload-all").removeAttribute("disabled");
  }
}
async function run(action: string, path?: string) {
  if (action === "upload" && !busy)
    return upload(view.state.selection.main.head);
  if (action === "upload-all") return uploadAll();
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
  "header button:not([popovertarget])",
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
