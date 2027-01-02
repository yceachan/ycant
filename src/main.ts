import {
  codeFolding,
  foldEffect,
  foldedRanges,
  unfoldAll,
} from "@codemirror/language";
import { preferences, focusMode, fullscreen, count, center } from "./reading";
import { checkLinks, pasteRich, imageMenu } from "./images";
import { EditorState, Transaction } from "@codemirror/state";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  EditorView,
  keymap,
  placeholder,
  runScopeHandlers,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  undo,
  redo,
  indentWithTab,
} from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { documentSearch, find } from "./find";
import { titlebar } from "./titlebar";
import { displayPath } from "./library";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import {
  archive,
  compare,
  checkpoint,
  forget,
  recover,
  versions,
} from "./recovery";
import { message } from "@tauri-apps/plugin-dialog";
import { tabs, place, remember, type Snapshot } from "./tabs";
import { navigation } from "./navigation";
import { frontMatter } from "./markdown";
import { localImage } from "./links";
import { Source } from "./document";
import { preview, toggle } from "./preview";
import "katex/dist/katex.min.css";
import "./style.css";
import "./flowchart.css";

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
  const code: number[] = [];
  const cursor = foldedRanges(view.state).iter();
  for (; cursor.value; cursor.next()) code.push(cursor.from);
  return {
    code,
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
titlebar(
  (action) => {
    view.focus();
    void run(action);
  },
  (e) => status(String(e), true),
);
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
type Job = { pos: number; id: string; retry?: () => void };
const pending = new Set<Job>();
const notice = get("upload-notice");
let noticeTimer: number;
function hideNotice() {
  clearTimeout(noticeTimer);
  notice.hidden = true;
}
function uploadNotice(text: string, running = false, canUndo = false) {
  clearTimeout(noticeTimer);
  notice.hidden = false;
  get("upload-message").textContent = text;
  get("upload-progress").hidden = !running;
  get("undo-upload").hidden = !canUndo;
  get("close-notice").hidden = running;
  if (!running) noticeTimer = window.setTimeout(hideNotice, 6500);
}
function progress(index: number, total: number) {
  const message = `正在上传图片 ${index}/${total}…`;
  uploadNotice(message, true);
  status(message);
}
get("close-notice").onclick = hideNotice;
get("undo-upload").onclick = () => {
  undo(view);
  view.focus();
  hideNotice();
};
function uploadButtons() {
  const running = Array.from(pending).some((job) => !job.retry);
  get("cancel-upload").hidden = !running;
  get("retry-upload").hidden = !Array.from(pending).some((job) => job.retry);
  for (const id of ["upload", "upload-all"])
    get(id).toggleAttribute("disabled", running);
}
function clearUploads() {
  hideNotice();
  for (const job of pending)
    if (job.id && !job.retry)
      void invoke("cancel_upload", { id: job.id }).catch((e) =>
        status(String(e), true),
      );
  pending.clear();
  uploadButtons();
}
get("cancel-upload").onclick = () => {
  hideNotice();
  for (const job of pending)
    if (!job.retry) {
      pending.delete(job);
      if (job.id)
        void invoke("cancel_upload", { id: job.id }).catch((e) =>
          status(String(e), true),
        );
    }
  uploadButtons();
  status("已取消上传");
};
get("retry-upload").onclick = () => {
  for (const job of [...pending]) job.retry?.();
};
document
  .querySelector("main")!
  .addEventListener(
    "contextmenu",
    (e) => imageMenu(e, view, rendering.links(), (msg) => status(msg, true)),
    true,
  );
const dirty = () => source.text !== saved;
// undefined means in sync, null means the file disappeared.
let conflict: string | null | undefined;
const needsSave = () => dirty() || conflict !== undefined;
let timer: number;
let saveTimer = 0;
let autosave = localStorage.getItem("autosave") === "on";
function setAuto() {
  get("autosave").setAttribute("aria-pressed", String(autosave));
}
setAuto();
function storageError(e: unknown) {
  status("本地恢复存储失败 · " + String(e), true);
}
function changed() {
  clearTimeout(saveTimer);
  if (!needsSave()) {
    void forget(noteId).catch(storageError);
    return;
  }
  void checkpoint(snapshot()).catch(storageError);
  if (autosave && file && conflict === undefined) {
    const target = source;
    const save = () => {
      if (target !== source || !dirty() || conflict !== undefined || !autosave)
        return;
      if (view.composing || busy) {
        saveTimer = window.setTimeout(save, 500);
        return;
      }
      void run("save");
    };
    saveTimer = window.setTimeout(save, 1600);
  }
}
function showRecovery(manual = false) {
  return recover(
    (id) => id === noteId || documents.has(id),
    async (note) => {
      if (busy) return;
      await run("tab");
      if (file || source.text) return;
      view.dispatch({
        changes: { from: 0, insert: note.text },
        userEvent: "input.recover",
      });
      await checkpoint(snapshot());
      await forget(note.id);
    },
    manual,
  ).catch(storageError);
}

function setConflict(disk?: string | null) {
  conflict = disk;
  get("conflict").hidden = typeof disk !== "string";
  get("missing").hidden = disk !== null;
}

function reconcile(disk: string | null, restore = false) {
  if (disk === null) {
    setConflict(null);
    changed();
    status();
    return;
  }
  if (!restore && disk === saved) {
    if (conflict !== undefined) {
      setConflict();
      changed();
      status();
    }
    return;
  }
  if (!restore && needsSave() && disk !== source.text) {
    setConflict(disk);
    status();
    return;
  }
  if (file && saved !== disk) void archive(file, saved).catch(storageError);
  setConflict();
  saved = disk;
  clearUploads();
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
  changed();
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
  await invoke("recent", { remember: true }).catch((e) =>
    status(String(e), true),
  );
  // Cover writes between opening the file and subscribing to its directory.
  queueRefresh();
}

function status(message = "", failed = false) {
  const title = file.split(/[\\/]/).at(-1) || "未命名";
  document.title = (needsSave() ? "● " : "") + title + " — ycant";
  get("name").textContent = (needsSave() ? "● " : "") + title;
  get("name").title = displayPath(file);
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
  get("count").textContent = count(view.state);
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
  clearUploads();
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
        codeFolding(),
        closeBrackets(),
        documentSearch,
        rendering.author,
        rendering.codeSelection,
        placeholder("开始写作…"),
        EditorView.lineWrapping,
        keymap.of([
          ...historyKeymap,
          ...searchKeymap,
          ...closeBracketsKeymap,
          ...rendering.keys,
          {
            key: "Escape",
            run() {
              focusMode(false);
              return false;
            },
          },
          indentWithTab,
          ...defaultKeymap,
        ]),
        rendering.field,
        rendering.editLinks,
        EditorView.domEventHandlers({
          paste(event) {
            return (
              insertFiles(
                event.clipboardData,
                view.state.selection.main.head,
              ) ||
              (rendering.richPaste(view.state.selection.main.head) &&
                pasteRich(event, view))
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
            // Once another edit reaches history, undo would target that edit.
            get("undo-upload").hidden = true;
            if (
              conflict !== undefined &&
              (!dirty() || source.text === conflict)
            )
              queueRefresh();
            if (!update.transactions.some((t) => t.isUserEvent("reload")))
              changed();
            for (const anchor of pending)
              anchor.pos = update.changes.mapPos(anchor.pos, 1);
            nav.update(
              rendering.headings(update.state.doc),
              update.state.selection.main.head,
              update.changes,
            );
          } else if (update.selectionSet)
            nav.highlight(update.state.selection.main.head);
          if (update.docChanged || update.selectionSet) {
            status();
            if (
              update.selectionSet &&
              !update.transactions.some((t) => t.isUserEvent("select.pointer"))
            )
              center(update.view);
          }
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
  else if (previous?.code?.length)
    view.dispatch({
      effects: rendering
        .folds(previous.code)
        .map((range) => foldEffect.of(range)),
    });
  view.focus();
  if (previous) view.scrollDOM.scrollTop = previous.scroll;
  if (state && needsSave()) changed();
  status();
}
function headingAt(fragment: string) {
  const slug = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s+/g, "-");
  return rendering
    .headings(view.state.doc)
    .find((h) => h.text === fragment || slug(h.text) === slug(fragment));
}
function jumpToHeading(fragment: string) {
  const heading = headingAt(fragment);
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
  if (!plain) unfoldAll(view);
  plain = !plain;
  get("mode").setAttribute("aria-pressed", String(plain));
  view.dispatch({ effects: toggle.of(plain), scrollIntoView: true });
  view.focus();
}
async function discard() {
  // A new/open shortcut can arrive before the watcher reports deletion.
  let warning = "文档有未保存的修改。";
  if (file && !needsSave()) {
    try {
      if ((await invoke<string | null>("read_current")) === null)
        reconcile(null);
      else if (!needsSave()) return true;
    } catch (e) {
      warning = String(e) + "。仍要放弃编辑器中的内容？";
    }
  } else if (!needsSave()) return true;
  const choice = await message(
    conflict === null
      ? "原文件已删除。是否重新创建后离开？"
      : "是否保存后离开？ " + warning,
    {
      title: "ycant",
      kind: "warning",
      buttons: { yes: "保存", no: "放弃修改", cancel: "继续编辑" },
    },
  );
  if (choice === "保存") {
    await saveNote(typeof conflict === "string" ? "as" : "save");
    return !needsSave();
  }
  return choice === "放弃修改";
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
async function upload(pos: number, files?: File[], job: Job = { pos, id: "" }) {
  job.retry = undefined;
  pending.add(job);
  uploadButtons();
  try {
    if (!files) {
      const picked = await invoke<[string, number[]] | null>("pick_image");
      if (!picked || !pending.has(job)) return;
      files = [
        new File([Uint8Array.from(picked[1])], "upload." + picked[0], {
          type: "image/" + picked[0],
        }),
      ];
    }
    const failed: File[] = [];
    let lastInsert;
    for (const [i, image] of files.entries()) {
      progress(i + 1, files.length);
      try {
        const bytes = new Uint8Array(await image.arrayBuffer());
        if (!pending.has(job)) return;
        job.id = crypto.randomUUID();
        const address = await invoke<string>("upload_image", {
          id: job.id,
          image: Array.from(bytes),
          extension: image.type.slice(6),
        });
        if (!pending.has(job)) return;
        const insert = "![图片](" + imageURL(address) + ")";
        const follow = view.state.selection.main.head === job.pos;
        view.dispatch({
          changes: { from: job.pos, insert },
          selection: follow ? { anchor: job.pos + insert.length } : undefined,
          scrollIntoView: follow,
          annotations: isolateHistory.of("full"),
          userEvent: "input.upload",
        });
        lastInsert = view.state.doc;
      } catch (e) {
        if (!pending.has(job)) return;
        failed.push(image);
        status(String(e), true);
      }
    }
    if (failed.length) {
      job.retry = () => void upload(job.pos, failed, job);
      if (files.length > 1) status(`${failed.length} 张上传失败，可重试`, true);
    } else status();
    const count = files.length - failed.length;
    uploadNotice(
      (count ? `成功上传 ${count} 张图片` : "") +
        (failed.length
          ? `${count ? "，" : ""}${failed.length} 张失败，可重试`
          : ""),
      false,
      count === 1 && view.state.doc === lastInsert,
    );
  } catch (e) {
    if (pending.has(job)) status(String(e), true);
  } finally {
    if (!job.retry) pending.delete(job);
    uploadButtons();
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
  if (busy) return;
  const names = new Set(Array.from(localImages(), (image) => image.name));
  if (!names.size) return status("没有需要上传的本地图片");
  if (!file) return status("请先保存文档", true);
  const path = file;
  const uploaded = new Map<string, string>(),
    failed: string[] = [];
  const job: Job = { pos: 0, id: "" };
  pending.add(job);
  uploadButtons();
  try {
    for (const name of names) {
      progress(uploaded.size + failed.length + 1, names.size);
      try {
        job.id = crypto.randomUUID();
        const address = await invoke<string>("upload_local_image", {
          id: job.id,
          name: decodeURIComponent(name),
        });
        uploaded.set(name, imageURL(address));
      } catch (e) {
        failed.push(name + " · " + String(e));
      }
      if (!pending.has(job)) return;
      if (path !== file) {
        hideNotice();
        return status("文档路径已更改，已停止上传", true);
      }
    }
    // Read fresh syntax ranges so edits made during upload are preserved.
    const changes = [];
    for (const { from, to, name } of localImages()) {
      const insert = uploaded.get(name);
      if (insert) changes.push({ from, to, insert });
    }
    if (changes.length)
      view.dispatch({
        changes,
        annotations: isolateHistory.of("full"),
        userEvent: "input.upload",
      });
    uploadNotice(
      `成功上传 ${uploaded.size} 张图片，替换 ${changes.length} 处地址` +
        (failed.length ? `，${failed.length} 张失败` : ""),
      false,
      changes.length > 0,
    );
    status(
      `已上传 ${uploaded.size} 张，更新 ${changes.length} 处` +
        (failed.length
          ? `，${failed.length} 张失败 · ${failed.join("\n")}`
          : ""),
      !!failed.length,
    );
  } finally {
    if (failed.length && pending.has(job))
      job.retry = () => {
        pending.delete(job);
        uploadButtons();
        void uploadAll();
      };
    else pending.delete(job);
    uploadButtons();
  }
}
async function saveNote(action: string) {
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
      if (!moved && saved !== text)
        void archive(
          file,
          typeof conflict === "string" ? conflict : saved,
        ).catch(storageError);
      file = result;
      saved = text;
      setConflict();
      changed();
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
}
async function run(action: string, path?: string) {
  if (action === "upload" && !busy)
    return upload(view.state.selection.main.head);
  if (action === "upload-all") return uploadAll();
  if (
    ["sidebar", "workspace", "files", "outline", "full-search"].includes(action)
  )
    focusMode(false);
  if (action === "sidebar") {
    nav.toggle();
    return;
  }
  if (busy) return;
  if (action === "workspace") return nav.pick();
  if (action === "files" || action === "outline") return nav.show(action);
  if (action === "quick") return nav.quick();
  if (action === "full-search") return nav.search();
  if (action === "find" || action === "replace") {
    nav.dismissOverlay();
    return find(view, action === "replace");
  }
  if (action === "select" && Number(path) === documents.active) return;
  if (action === "close-tab" && documents.count === 1) action = "new";
  if (action === "check-links")
    return checkLinks(view, rendering.links(), (text) => !!headingAt(text));
  if (action === "reading") return preferences(view);
  if (action === "focus") return focusMode();
  if (action === "fullscreen")
    return fullscreen().catch((e) => status(String(e), true));
  if (action === "autosave") {
    autosave = !autosave;
    localStorage.setItem("autosave", autosave ? "on" : "off");
    setAuto();
    changed();
    return;
  }
  if (action === "history") {
    const target = source;
    return versions(file, source.text, (text) => {
      if (target !== source)
        return status("文档已更改，请重新打开历史版本", true);
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: new Source(text).initial,
        },
        userEvent: "input.restore",
      });
    }).catch(storageError);
  }
  if (action === "recover") return showRecovery(true);
  if (action === "compare" && typeof conflict === "string") {
    compare("磁盘版本与当前内容", conflict, source.text);
    return;
  }
  const outgoing = noteId;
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
    if (["html", "pdf", "print"].includes(action)) {
      const text = view.state.doc.toString();
      status("正在准备输出…");
      const { output } = await import("./output");
      const written = await output(action, text, file);
      status(written ? "已导出 " + action.toUpperCase() : "");
      return;
    }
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
        const index = documents.find(note.path);
        if (index >= 0) {
          const existing = documents.get(index)!;
          documents.remove(index);
          load(existing, existing);
        } else load(note);
        await watch();
      }
    }
    if (action === "restore") {
      const local = source.text;
      const disk = await invoke<string | null>("read_current");
      reconcile(disk, local === source.text && !view.composing);
    }
    if (["save", "overwrite", "as"].includes(action)) await saveNote(action);
    if (action === "mode") mode();
    if (action === "undo") undo(view);
    if (action === "redo") redo(view);
    if (action === "cut" || action === "copy") {
      if (!document.execCommand(action)) status("无法访问剪贴板", true);
    }
    if (action === "paste") {
      const clipboardData = new DataTransfer();
      for (const item of await navigator.clipboard.read()) {
        for (const type of item.types) {
          if (type === "text/plain" || type === "text/html")
            clipboardData.setData(
              type,
              await (await item.getType(type)).text(),
            );
          else if (type === "image/png")
            clipboardData.items.add(
              new File([await item.getType(type)], "image.png", { type }),
            );
        }
      }
      if (clipboardData.items.length)
        view.contentDOM.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
    }
    const key = (
      {
        bold: "b",
        italic: "i",
        strike: "X",
        link: "k",
        "select-all": "a",
      } as Record<string, string>
    )[action];
    if (key)
      runScopeHandlers(
        view,
        new KeyboardEvent("keydown", {
          key,
          ctrlKey: true,
          shiftKey: key === "X",
        }),
        "editor",
      );
    if (action === "close") {
      if (documents.dirty() >= 0)
        return status("请先保存或关闭其他未保存的标签页", true);
      await forget(noteId);
      rendering.destroy();
      await getCurrentWindow().destroy();
    }
  } catch (e) {
    status(String(e), true);
  } finally {
    busy = false;
    if (leaving && !keep && noteId !== outgoing)
      void forget(outgoing).catch(storageError);
    if (leaving && view.dom.inert) {
      view.dom.inert = false;
      view.focus();
    }
  }
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "#conflict button, #missing button",
)) {
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = () => void run(button.dataset.action ?? button.id);
}
document.addEventListener(
  "keydown",
  (e) => {
    if (!document.querySelector("dialog[open]")) {
      if (
        e.key === "Escape" &&
        !view.hasFocus &&
        !view.dom.contains(e.target as Node)
      )
        focusMode(false);
      if (e.key === "F8" || e.key === "F11") {
        e.preventDefault();
        void run(e.key === "F8" ? "focus" : "fullscreen");
        return;
      }
    }
    if (
      !(e.ctrlKey || e.metaKey) ||
      e.isComposing ||
      document.querySelector("dialog[open]")
    )
      return;
    const action = (
      {
        l: e.shiftKey ? "sidebar" : undefined,
        o: "open",
        s: e.shiftKey ? "as" : "save",
        n: "new",
        "/": "mode",
        h: "replace",
        f: e.shiftKey ? "full-search" : "find",
        p: e.shiftKey ? "print" : "quick",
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
void run("startup").then(() => showRecovery());
