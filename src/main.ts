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
  view = new EditorView({
    parent: document.querySelector("main")!,
    state: EditorState.create({
      doc: source.initial,
      extensions: [
        history(),
        search({ top: true }),
        drawSelection(),
        placeholder("开始写作…"),
        EditorView.lineWrapping,
        keymap.of([
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
          ...defaultKeymap,
        ]),
        rendering.field,
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) source.update(tr);
          if (update.docChanged || update.selectionSet) status();
        }),
      ],
    }),
  });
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
async function run(action: string) {
  if (busy) return;
  busy = true;
  try {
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
        o: "open",
        s: e.shiftKey ? "as" : "save",
        n: "new",
        "/": "mode",
        f: "find",
      } as Record<string, string>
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
