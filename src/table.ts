import { WidgetType, type EditorView } from "@codemirror/view";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { invoke } from "@tauri-apps/api/core";
import { localImage } from "./links";
import { forMarked } from "./markdown";

function cells(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((x) => x.trim());
}

export async function imageData(name: string) {
  const data = await invoke<ArrayBuffer>("local_image", {
    name: decodeURIComponent(name),
  });
  return URL.createObjectURL(new Blob([data]));
}

function render(cell: HTMLElement, value: string, view: EditorView) {
  const fragment = DOMPurify.sanitize(
    marked.parseInline(forMarked(value), { async: false }),
    {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: ["em", "strong", "code", "del", "br", "img"],
      ALLOWED_ATTR: ["src", "alt", "title"],
    },
  );
  if (!fragment) {
    cell.textContent = value;
    return;
  }
  for (const img of fragment.querySelectorAll("img")) {
    const url = img.getAttribute("src") ?? "";
    img.referrerPolicy = "no-referrer";
    if (/^https?:\/\//i.test(url)) continue;
    img.removeAttribute("src");
    if (url && localImage(url))
      void imageData(url)
        .then((src) => {
          img.onload = img.onerror = () => {
            URL.revokeObjectURL(src);
            view.requestMeasure();
          };
          img.src = src;
        })
        .catch((e) => (img.title = String(e)));
  }
  cell.replaceChildren(fragment);
}

// Keep the focused input alive while each keystroke updates the Markdown.
export class Table extends WidgetType {
  constructor(
    readonly pos: number,
    readonly text: string,
  ) {
    super();
  }
  eq(other: Table) {
    return this.pos === other.pos && this.text === other.text;
  }
  updateDOM(el: HTMLElement) {
    return el.matches(":focus-within") && el.dataset.text === this.text;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "preview table";
    const bar = box.appendChild(document.createElement("div"));
    bar.className = "table-actions";
    const table = box.appendChild(document.createElement("table"));
    const lines = this.text.split("\n"),
      rows = lines.map(cells);
    const columns = rows[0].length;
    for (const row of rows) while (row.length < columns) row.push("");
    let current = this.text,
      r = 0,
      c = 0;
    const apply = (next: string) => {
      if (current === next) return;
      const before = current;
      current = next;
      box.dataset.text = next;
      view.dispatch({
        changes: { from: this.pos, to: this.pos + before.length, insert: next },
        userEvent: "input.table",
      });
    };
    function edit(row: number, col: number) {
      const cell = table.rows[row === 0 ? 0 : row - 1]?.cells[col];
      if (!cell || cell.querySelector("input")) return;
      r = row;
      c = col;
      const input = document.createElement("input");
      input.value = rows[row][col].replace(/\\\|/g, "|");
      input.setAttribute("aria-label", "编辑单元格");
      input.oninput = () => {
        rows[row][col] = input.value.replace(/(?<!\\)\|/g, "\\|");
        lines[row] = "| " + rows[row].join(" | ") + " |";
        apply(lines.join("\n"));
      };
      input.onblur = () => {
        if (cell.isConnected) render(cell, rows[row][col], view);
      };
      input.onkeydown = (e) => {
        if (e.key === "Escape") {
          view.focus();
          return;
        }
        if (e.key !== "Tab" && e.key !== "Enter") return;
        e.preventDefault();
        const idx =
          (row === 0 ? 0 : row - 1) * columns + col + (e.shiftKey ? -1 : 1);
        const next = Math.floor(idx / columns);
        if (idx < 0 || next >= rows.length - 1) {
          view.focus();
          return;
        }
        edit(next ? next + 1 : 0, idx % columns);
      };
      cell.replaceChildren(input);
      input.focus();
      input.select();
    }
    for (const [index, row] of rows.entries()) {
      if (index === 1) continue;
      const tr = table.insertRow();
      for (let j = 0; j < columns; j++) {
        const cell = tr.appendChild(
          document.createElement(index ? "td" : "th"),
        );
        const align = rows[1][j];
        cell.style.textAlign = align.endsWith(":")
          ? align.startsWith(":")
            ? "center"
            : "right"
          : "left";
        render(cell, row[j], view);
        cell.onclick = () => edit(index, j);
      }
    }
    for (const [title, action] of [
      [
        "下方插行",
        () => rows.splice(r ? r + 1 : 2, 0, Array(columns).fill("")),
      ],
      ["删除行", () => rows.splice(r, 1)],
      [
        "右侧插列",
        () =>
          rows.forEach((row, n) => row.splice(c + 1, 0, n === 1 ? "---" : "")),
      ],
      ["删除列", () => rows.forEach((row) => row.splice(c, 1))],
    ] as const) {
      const b = bar.appendChild(document.createElement("button"));
      b.textContent = title;
      b.onclick = () => {
        if ((title === "删除行" && !r) || (title === "删除列" && columns === 1))
          return;
        action();
        view.focus();
        apply(rows.map((row) => "| " + row.join(" | ") + " |").join("\n"));
      };
    }
    return box;
  }
}
