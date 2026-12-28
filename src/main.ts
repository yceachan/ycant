import { EditorState, Transaction } from "@codemirror/state";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { EditorView, keymap, placeholder } from "@codemirror/view";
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
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { tabs, place, remember, type Snapshot } from "./tabs";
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
function jump(pos: number) {
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }),
  });
  view.focus();
}
let noteId = "";
const documents = tabs(
  (i) => void run("select", String(i)),
  () => void run("close-tab"),
);
function position() {
  return {
    cursor: view.state.selection.main.head,
    scroll: view.scrollDOM.scrollTop,
    folds: nav.collapsed(),
  };
}
function snapshot(): Snapshot {
  return {
    path: file,
    text: source.text,
    saved,
    conflict,
    position: position(),
    plain,
    id: noteId,
  };
}
async function openAt(path: string, line = 0, add = false, recent = false) {
  const index = documents.find(path);
  if (index >= 0) await run("select", String(index));
  else if (path !== file)
    await run(add ? "add-entry" : recent ? "recent" : "entry", path);
  if (file === path && line > 0 && line <= view.state.doc.lines)
    jump(view.state.doc.line(line).from);
}
const nav = navigation(
  openAt,
  async (old, dest) => {
    const renamed = (path: string) =>
      path === old || path.startsWith(old + "/") || path.startsWith(old + "\\")
        ? dest + path.slice(old.length)
        : path;
    documents.move(renamed);
    if (file !== renamed(file)) {
      file = renamed(file);
      nav.current(file);
      await watch();
    }
    status();
  },
  jump,
  (e) => status(e, true),
);
const pending = new Set<{ pos: number }>();
let uploadingAll = false;
const dirty = () => source.text !== saved;
// undefined means in sync, null means the file disappeared.
let conflict: string | null | undefined;
const needsSave = () => dirty() || conflict !== undefined;
let timer: number;

function setConflict(disk?: string | null) {
  conflict = disk;
  get("conflict").hidden = typeof disk !== "string";
  get("missing").hidden = disk !== null;
}

function reconcile(disk: string | null, restore = false) {
  if (disk === null) {
    setConflict(null);
    status();
    return;
  }
  if (!restore && disk === saved) {
    if (conflict !== undefined) {
      setConflict();
      status();
    }
    return;
  }
  if (!restore && needsSave() && disk !== source.text) {
    setConflict(disk);
    status();
    return;
  }
  setConflict();
  saved = disk;
  source = new Source(disk);
  // Replace only the changed range so CodeMirror can map the cursor and scroll.
  const before = view.state.doc.toString(),
    after = source.initial;
  let from = 0,
    to = before.length,
    end = after.length;
  while (from < to && from < end && before[from] === after[from]) from++;
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to--;
    end--;
  }
  if (from !== to || from !== end)
    view.dispatch({
      changes: { from, to, insert: after.slice(from, end) },
      userEvent: "reload",
      annotations: Transaction.addToHistory.of(false),
      effects: view.scrollSnapshot(),
    });
  status("已同步磁盘版本");
}

function queueRefresh() {
  window.clearTimeout(timer);
  const path = file;
  const id = window.setTimeout(async () => {
    if (!path || path !== file) return;
    if (busy || view.composing) return queueRefresh();
    const baseline = saved;
    try {
      const disk = await invoke<string | null>("read_current");
      if (id !== timer || path !== file) return;
      if (busy || view.composing || baseline !== saved) return queueRefresh();
      reconcile(disk);
    } catch (e) {
      if (id === timer && path === file) status(String(e), true);
    }
  }, 70);
  timer = id;
}

async function watch() {
  const path = file;
  const onChange = new Channel<string | null>((error) => {
    if (path !== file) return;
    if (error) status("监听文档失败 · " + error, true);
    else queueRefresh();
  });
  await invoke("watch_note", { onChange });
  await invoke("recent", { remember: true });
  // Cover writes between opening the file and subscribing to its directory.
  queueRefresh();
}

function status(message = "", failed = false) {
  const title = file.split(/[\\/]/).at(-1) || "未命名";
  document.title = (needsSave() ? "● " : "") + title + " — ycant";
  get("name").textContent = (needsSave() ? "● " : "") + title;
  get("name").title = file;
  documents.draw(get("name").textContent!);
  get("status").textContent =
    message ||
    (conflict === null
      ? "原文件已删除"
      : needsSave()
        ? "尚未保存"
        : file
          ? "已保存"
          : "新文档");
  get("status").classList.toggle("error", failed);
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.head);
  get("count").textContent =
    "第 " + line.number + " 行   ·   " + doc.length + " 字符";
}
function load(note: Note = { path: "", text: "" }, state?: Snapshot) {
  const previous =
    state?.position ?? (file !== note.path ? place(note.path) : undefined);
  noteId = state?.id ?? crypto.randomUUID();
  setConflict(state?.conflict);
  rendering?.destroy();
  view?.destroy();
  file = note.path;
  saved = state?.saved ?? note.text;
  source = new Source(note.text);
  plain = false;
  get("mode").setAttribute("aria-pressed", "false");
  rendering = preview(follow);
  const header = frontMatter(source.initial);
  const anchor = previous
    ? Math.min(previous.cursor, source.initial.length)
    : header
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
        rendering.author,
        rendering.codeSelection,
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
          for (const tr of update.transactions)
            if (!tr.isUserEvent("reload")) source.update(tr);
          if (update.docChanged) {
            if (
              conflict !== undefined &&
              (!dirty() || source.text === conflict)
            )
              queueRefresh();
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
  nav.update(
    rendering.headings(view.state.doc),
    anchor,
    undefined,
    previous?.folds,
  );
  if (state?.plain) mode();
  view.focus();
  if (previous) view.scrollDOM.scrollTop = previous.scroll;
  status();
}
function jumpToHeading(fragment: string) {
  const slug = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s+/g, "-");
  const heading = rendering
    .headings(view.state.doc)
    .find((h) => h.text === fragment || slug(h.text) === slug(fragment));
  if (!heading) return status("找不到标题 · " + fragment, true);
  jump(heading.pos);
}
async function follow(address: string) {
  try {
    if (/^https?:\/\//i.test(address))
      return await invoke("open_web", { address });
    const [relative, fragment] = address.split("#", 2);
    const title = decodeURIComponent(fragment ?? "");
    if (!relative) return jumpToHeading(title);
    const path = await invoke<string>("link_path", {
      name: decodeURIComponent(relative),
    });
    if (file !== path) await openAt(path);
    if (file === path && title) jumpToHeading(title);
  } catch (e) {
    status(String(e), true);
  }
}
function mode() {
  plain = !plain;
  get("mode").setAttribute("aria-pressed", String(plain));
  view.dispatch({ effects: toggle.of(plain), scrollIntoView: true });
  view.focus();
}
async function discard() {
  // A new/open shortcut can arrive before the watcher reports deletion.
  let warning = "文档有未保存的修改。放弃这些修改？";
  if (file && !needsSave()) {
    try {
      if ((await invoke<string | null>("read_current")) === null)
        reconcile(null);
      else if (!needsSave()) return true;
    } catch (e) {
      warning = String(e) + "。仍要放弃编辑器中的内容？";
    }
  } else if (!needsSave()) return true;
  return ask(
    conflict === null ? "原文件已删除。放弃编辑器中的内容？" : warning,
    {
      title: "ycant",
      kind: "warning",
      okLabel: "放弃修改",
      cancelLabel: "继续编辑",
    },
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
  const target = source,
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
      if (target !== source) return;
      const address = await invoke<string | null>("upload_image", args);
      if (target !== source) return;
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
    if (target === source) status(String(e), true);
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
  const target = source,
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
      if (target !== source) return;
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
  if (action === "quick" || action === "full-search")
    return nav.search(action === "full-search");
  if (action === "select" && Number(path) === documents.active) return;
  if (action === "close-tab" && documents.count === 1) action = "new";
  busy = true;
  const leaving = [
    "entry",
    "recent",
    "open",
    "new",
    "startup",
    "close",
    "close-tab",
    "select",
    "tab",
    "add-entry",
  ].includes(action);
  const keep = ["select", "tab", "add-entry", "startup"].includes(action);
  if (leaving) view.dom.inert = true;
  try {
    if (leaving) remember(file, position());
    if (leaving && !keep && !(await discard())) return;
    if (action === "tab" || action === "add-entry") {
      const old = snapshot();
      const next =
        action === "tab"
          ? undefined
          : await invoke<Note>("open_entry", { path });
      if (!next) await invoke("new_note");
      documents.add(old);
      load(next);
      if (next) await watch();
      return;
    }
    if (action === "select" || action === "close-tab") {
      const index =
        action === "select"
          ? Number(path)
          : documents.active === 0
            ? 1
            : documents.active - 1;
      const next = documents.get(index)!;
      if (next.path) await invoke("activate_note", { path: next.path });
      else await invoke("new_note");
      if (action === "select") documents.switch(index, snapshot());
      else documents.remove(index);
      load(next, next);
      if (next.path) await watch();
      return;
    }
    if (action === "entry" || action === "recent") {
      load(
        await invoke<Note>(action === "recent" ? "open_recent" : "open_entry", {
          path,
        }),
      );
      await watch();
    }
    if (action === "new") {
      await invoke("new_note");
      load();
    }
    if (action === "startup" || action === "open") {
      const note = await invoke<Note | null>("open_note", {
        startup: action === "startup",
      });
      if (note) {
        load(note);
        await watch();
      }
    }
    if (action === "restore") {
      const local = source.text;
      const disk = await invoke<string | null>("read_current");
      reconcile(disk, local === source.text && !view.composing);
    }
    if (action === "save" && typeof conflict === "string") {
      return status("文件有冲突，请选择恢复或保存", true);
    }
    if (action === "as" || action === "save" || action === "overwrite") {
      const text = source.text;
      const result = await invoke<string | { disk: string | null } | null>(
        "save_note",
        {
          text,
          expected:
            action === "overwrite" || conflict === null ? conflict : saved,
          saveAs: action === "as",
        },
      );
      if (typeof result === "string") {
        const moved = file !== result;
        file = result;
        saved = text;
        setConflict();
        status();
        if (moved) {
          nav.current(file);
          await watch();
        }
      } else if (result) {
        reconcile(result.disk);
        if (typeof conflict === "string")
          status("磁盘版本已更新，请确认是否覆盖", true);
      }
    }
    if (action === "mode") mode();
    if (action === "undo") undo(view);
    if (action === "redo") redo(view);
    if (action === "find") openSearchPanel(view);
    if (action === "close") {
      if (documents.dirty() >= 0)
        return status("请先保存或关闭其他未保存的标签页", true);
      rendering.destroy();
      await getCurrentWindow().destroy();
    }
  } catch (e) {
    status(String(e), true);
  } finally {
    busy = false;
    if (leaving && view.dom.inert) {
      view.dom.inert = false;
      view.focus();
    }
  }
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "header button:not([popovertarget]), #conflict button, #missing button",
)) {
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = () => void run(button.dataset.action ?? button.id);
}
get("tools").onclick = (e) => {
  const action = (e.target as HTMLElement).closest("button")?.dataset.command;
  if (action) {
    get("tools").hidePopover();
    void run(action);
  }
};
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
        f: e.shiftKey ? "full-search" : "find",
        p: "quick",
        t: "tab",
        w: "close-tab",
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
