import { EditorView } from "@codemirror/view";
import type { EditorState, Text } from "@codemirror/state";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { dialog } from "./controls";

const prefs = {
  theme: "system",
  font: "sans",
  size: 16,
  width: 0,
  numbers: false,
  wrap: true,
  typewriter: false,
};
Object.assign(prefs, JSON.parse(localStorage.getItem("reading") ?? "{}"));
const root = document.documentElement;
const dark = matchMedia("(prefers-color-scheme: dark)");
function apply() {
  root.dataset.theme =
    prefs.theme === "system" ? (dark.matches ? "dark" : "light") : prefs.theme;
  root.style.setProperty("--body-font", "var(--" + prefs.font + ")");
  root.style.setProperty("--body-size", prefs.size + "px");
  root.style.setProperty(
    "--body-width",
    prefs.width ? prefs.width + "px" : "none",
  );
  root.classList.toggle("numbers", prefs.numbers);
  root.classList.toggle("nowrap", !prefs.wrap);
  root.classList.toggle("typewriter", prefs.typewriter);
}
apply();
dark.onchange = apply;
export function focusMode(on = !root.classList.contains("focus")) {
  root.classList.toggle("focus", on);
}
export async function fullscreen() {
  if (isTauri()) {
    const win = getCurrentWindow();
    await win.setFullscreen(!(await win.isFullscreen()));
  } else if (document.fullscreenElement) await document.exitFullscreen();
  else await root.requestFullscreen();
}
export function preferences(view: EditorView) {
  const box = dialog("阅读与排版");
  const panel = box.appendChild(document.createElement("div"));
  panel.className = "preferences";
  panel.innerHTML = `
 <label>主题<select name="theme"><option value="system">跟随系统</option><option value="dark">深色</option><option value="light">浅色</option></select></label>
 <label>字体<select name="font"><option value="sans">无衬线</option><option value="serif">衬线</option><option value="mono">等宽</option></select></label>
 <label>字号<input name="size" type="number" min="12" max="40"></label>
 <label>行宽<select name="width"><option value="0">自适应</option><option value="560">窄 · 560 px</option><option value="760">中 · 760 px</option><option value="980">宽 · 980 px</option></select></label>
 <label>代码行号<input type="checkbox" name="numbers"></label>
 <label>代码换行<input type="checkbox" name="wrap"></label>
 <label>打字机模式<input type="checkbox" name="typewriter"></label>`;
  for (const f of panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    "input,select",
  )) {
    const key = f.name as keyof typeof prefs;
    const value = prefs[key];
    if (f instanceof HTMLInputElement && f.type === "checkbox")
      f.checked = !!value;
    else f.value = String(value);
    f.onchange = () => {
      if (!f.reportValidity() || !f.value) return;
      Object.assign(prefs, {
        [key]:
          f instanceof HTMLInputElement && f.type === "checkbox"
            ? f.checked
            : typeof value === "number"
              ? Number(f.value)
              : f.value,
      });
      localStorage.setItem("reading", JSON.stringify(prefs));
      apply();
      view.requestMeasure();
    };
  }
  box.addEventListener("close", () => {
    view.focus();
    center(view);
  });
  box.showModal();
}
export function center(view: EditorView) {
  if (!prefs.typewriter) return;
  requestAnimationFrame(() => {
    if (view.dom.isConnected && !view.composing)
      view.dispatch({
        effects: EditorView.scrollIntoView(view.state.selection.main.head, {
          y: "center",
        }),
      });
  });
}
function words(text: string) {
  return (
    (text.match(/\p{Script=Han}/gu)?.length ?? 0) +
    " 汉字 · " +
    (text.match(/[a-z]+(?:['’-][a-z]+)*/gi)?.length ?? 0) +
    " 英文词"
  );
}
let last: Text,
  total = "";
export function count({ doc, selection }: EditorState) {
  const { head, from, to, empty } = selection.main;
  if (last !== doc) {
    total = words(doc.toString());
    last = doc;
  }
  return (
    "第 " +
    doc.lineAt(head).number +
    " 行 · " +
    (empty
      ? doc.length + " 字符 · " + total
      : "选中 " + (to - from) + " 字符 · " + words(doc.sliceString(from, to)))
  );
}
