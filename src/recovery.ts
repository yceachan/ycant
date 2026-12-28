import { diffLines } from "diff";
import { createStore, del, entries, get, set, update } from "idb-keyval";
import { dialog, button } from "./controls";
import type { Snapshot } from "./tabs";

const drafts = createStore("ycant-drafts", "documents");
type Version = { time: number; text: string };
export function checkpoint(note: Snapshot) {
  return set(note.id, note, drafts);
}
export function forget(id: string) {
  return del(id, drafts);
}
export function archive(path: string, text: string) {
  return update<Version[]>(path, (old) => {
    if (old?.[0]?.text === text) return old;
    return [{ time: Date.now(), text }, ...(old ?? [])].slice(0, 30);
  });
}
export function compare(title: string, older: string, local: string) {
  const box = dialog(title);
  const pre = box.appendChild(document.createElement("pre"));
  pre.className = "diff";
  const parts = diffLines(older, local, { timeout: 500 });
  if (parts)
    for (const part of parts) {
      const span = pre.appendChild(
        document.createElement(
          part.added ? "ins" : part.removed ? "del" : "span",
        ),
      );
      span.textContent = part.value;
    }
  else pre.textContent = older + "\n—— 当前编辑区 ——\n" + local;
  box.showModal();
  return box;
}
export async function versions(
  path: string,
  text: string,
  restore: (value: string) => void,
) {
  const list = await get<Version[]>(path);
  const box = dialog("历史版本");
  if (!list?.length) box.append("当前文档暂无历史版本。");
  for (const item of list ?? [])
    box.append(
      button(
        new Date(item.time).toLocaleString() +
          " · " +
          item.text.length +
          " 字符",
        () => {
          const diff = compare("历史版本与当前内容", item.text, text);
          diff.append(
            button("恢复到编辑区", () => {
              diff.close();
              box.close();
              restore(item.text);
            }),
          );
        },
      ),
    );
  box.showModal();
}
export async function recover(
  active: (id: string) => boolean,
  open: (note: Snapshot) => Promise<void>,
  manual = false,
) {
  const list = (await entries<string, Snapshot>(drafts)).filter(
    ([id]) => !active(id),
  );
  if (!list.length && !manual) return;
  const box = dialog("恢复未保存的文档");
  if (!list.length) box.append("暂无可恢复的草稿。");
  for (const [id, note] of list) {
    const row = box.appendChild(document.createElement("div"));
    row.className = "recovery-item";
    row.append(
      button((note.path || "未命名") + " · " + note.text.slice(0, 36), () => {
        const diff = compare("上次保存与草稿", note.saved, note.text);
        diff.append(
          button("作为新草稿打开", async () => {
            await open(note);
            diff.close();
            row.remove();
            if (!box.querySelector(".recovery-item")) box.close();
          }),
        );
      }),
      button("丢弃", async () => {
        if (!confirm("永久丢弃此恢复副本？")) return;
        await forget(id);
        row.remove();
        if (!box.querySelector(".recovery-item")) box.close();
      }),
    );
  }
  box.showModal();
}
