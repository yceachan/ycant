import { foldEffect, foldedRanges, unfoldEffect } from "@codemirror/language";
import {
  Decoration,
  EditorView,
  showTooltip,
  tooltips,
  type Tooltip,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import {
  StateField,
  StateEffect,
  EditorState,
  type Range,
  type Transaction,
} from "@codemirror/state";
import { author } from "./author";
import { frontMatter, markdown, outline, writingKeys } from "./markdown";
import { CopyCode, highlight, codeRanges, codeSelection } from "./code";
import { destinations, localImage, type Destination } from "./links";
import type { Tree } from "@lezer/common";
import { mount } from "../vendor/pele-elk-enhance/src";
import { invoke } from "@tauri-apps/api/core";
import { Table } from "./table";
import { mathTooltip, renderMath } from "./math";

export const toggle = StateEffect.define<boolean>();
const refresh = StateEffect.define<null>();
function enter(view: EditorView, pos: number) {
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}
class Jump extends WidgetType {
  constructor(
    readonly label: string,
    readonly target: number,
    readonly hint: string,
    readonly kind: string,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = this.kind;
    button.title = this.hint;
    button.textContent = this.label;
    button.onclick = () => enter(view, this.target);
    return button;
  }
}
class Contents extends WidgetType {
  constructor(readonly items: ReturnType<typeof outline>) {
    super();
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "contents";
    for (const h of this.items) {
      const button = new Jump(h.text, h.pos, "跳转到标题", "toc-link").toDOM(
        view,
      );
      button.style.paddingLeft = h.level + "em";
      box.append(button);
    }
    return box;
  }
}
class Content extends WidgetType {
  constructor(
    readonly kind: string,
    readonly value: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(other: Content) {
    return (
      this.kind === other.kind &&
      this.value === other.value &&
      this.block === other.block
    );
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = "preview " + this.kind;
    if (this.kind !== "task")
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const size = this.kind === "math" ? 1 : this.kind === "display" ? 2 : 0;
        enter(view, view.posAtDOM(el) + size);
      });
    if (this.kind === "task") {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = this.value.toLowerCase() === "[x]";
      box.setAttribute("aria-label", "切换任务完成状态");
      box.onclick = () => {
        const pos = view.posAtDOM(el) + 1;
        view.dispatch({
          changes: { from: pos, to: pos + 1, insert: box.checked ? "x" : " " },
          userEvent: "input.task",
        });
        view.focus();
      };
      el.append(box);
    }
    if (this.kind === "alert-title") el.textContent = this.value;
    if (this.kind === "math" || this.kind === "display")
      renderMath(el, this.value, this.kind === "display");
    return el;
  }
}

class ImagePreview extends WidgetType {
  private el?: HTMLSpanElement;
  private view?: EditorView;
  private source = "";
  private url = "";
  private start = 0;
  private editing = false;

  ignoreEvent(event: Event) {
    return event.type !== "mousedown";
  }
  update(
    start: number,
    source: string,
    url: string,
    editing: boolean,
    hold: boolean,
  ) {
    this.start = start;
    this.editing = editing;
    if (this.el) this.position(this.el);
    // Keep the last committed image while the address is being typed.
    if ((hold && this.source) || (source === this.source && url === this.url))
      return;
    this.source = source;
    this.url = url;
    if (this.el) this.load(this.el);
  }
  private position(el: HTMLElement) {
    el.dataset.start = String(this.start);
    el.classList.toggle("image-editing", this.editing);
  }
  toDOM(view: EditorView) {
    this.view = view;
    if (!this.el) {
      this.el = document.createElement("span");
      this.el.className = "preview image";
      this.position(this.el);
      this.load(this.el);
    }
    return this.el;
  }
  private load(el: HTMLElement) {
    const { source, url } = this;
    const label =
      source.match(/^!\[([^\]]*)\]/)?.[1] ||
      source.match(/\salt=["']([^"']*)["']/i)?.[1] ||
      "图片";
    const img = new Image();
    img.alt = label;
    const width = source.match(/^<img\b.*?\swidth=["']?(\d+)/i)?.[1];
    if (width) img.width = Number(width);
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    const show = (error?: string) => {
      if (source !== this.source || url !== this.url) return;
      el.title = error || "点击编辑图片地址";
      el.classList.toggle("error", !!error);
      el.replaceChildren(error ? "▧ " + label : img);
      if (el.isConnected) this.view?.requestMeasure();
    };
    if (!el.firstChild) el.textContent = "▧ " + label;
    const load = (src: string, blob = false) => {
      const done = (error?: string) => {
        if (blob) URL.revokeObjectURL(src);
        show(error);
      };
      img.onload = () => done();
      img.onerror = () => done("图片加载失败");
      img.src = src;
    };
    if (/^https?:\/\//i.test(url)) load(url);
    else if (localImage(url)) {
      Promise.resolve()
        .then(() =>
          invoke<ArrayBuffer>("local_image", { name: decodeURIComponent(url) }),
        )
        .then((data) => load(URL.createObjectURL(new Blob([data])), true))
        .catch((e) => show(String(e)));
    } else show("不支持的图片地址");
  }
}
class FoldCode extends WidgetType {
  constructor(
    readonly from: number,
    readonly to: number,
  ) {
    super();
  }
  eq(other: FoldCode) {
    return other.from === this.from && other.to === this.to;
  }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.className = "fold-code";
    button.title = "折叠或展开代码";
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => {
      const { from, to } = this;
      const folds = foldedRanges(view.state).iter(from);
      const folded = folds.value && folds.from === from;
      view.dispatch({
        effects: (folded ? unfoldEffect : foldEffect).of({ from, to }),
        selection: { anchor: from },
      });
      view.focus();
    };
    return button;
  }
}
class Diagram extends WidgetType {
  readonly el = document.createElement("section");
  readonly canvas = document.createElement("div");
  readonly message = document.createElement("div");
  chart?: ReturnType<typeof mount>;
  view?: EditorView;
  source = "";
  pos = 0;
  error = false;

  constructor() {
    super();
    this.el.className = "preview diagram fit";
    this.message.className = "diagnostic";
    this.el.append(this.canvas, this.message);
    this.el.addEventListener("mousedown", (e) => {
      if (
        e.target !== this.el &&
        !(e.target as Element).closest("svg, .diagnostic")
      )
        return;
      e.preventDefault();
      if (this.view) enter(this.view, this.view.state.doc.lineAt(this.pos).to);
    });
    const tools = document.createElement("aside");
    const fit = document.createElement("button");
    fit.title = "切换原始尺寸与适应宽度";
    fit.textContent = "原寸";
    const size = (zoom?: number) => {
      this.el.classList.toggle("fit", zoom === undefined);
      fit.textContent = zoom === undefined ? "原寸" : "全图";
      this.chart?.setZoom(zoom ?? 1);
      this.view?.requestMeasure();
    };
    fit.onclick = () => size(this.el.classList.contains("fit") ? 1 : undefined);
    tools.append(fit);
    for (const [name, factor] of [
      ["−", 0.8],
      ["+", 1.25],
    ] as const) {
      const button = document.createElement("button");
      button.textContent = name;
      button.title = factor > 1 ? "放大" : "缩小";
      button.onclick = () => {
        const svg = this.canvas.querySelector("svg");
        if (!svg) return;
        const current =
          svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
        size(Math.min(4, Math.max(Math.min(current, 0.1), current * factor)));
      };
      tools.append(button);
    }
    for (const kind of ["svg", "png"] as const) {
      const button = document.createElement("button");
      button.textContent = kind.toUpperCase();
      button.title = "导出 " + button.textContent;
      button.onclick = async () => {
        button.disabled = true;
        try {
          const { saveDiagram } = await import("./output");
          await saveDiagram(this.source, kind);
          this.message.textContent = "";
        } catch (e) {
          this.message.textContent = String(e);
        } finally {
          button.disabled = false;
        }
      };
      tools.append(button);
    }
    this.el.append(tools);
  }
  update(source: string) {
    if (this.source === source) return;
    this.source = source;
    if (this.chart) void this.chart.update(source);
  }
  toDOM(view: EditorView) {
    this.view = view;
    this.chart ??= mount(this.canvas, this.source, {
      onError: (err) => {
        this.message.textContent = err?.message ?? "";
        this.canvas.hidden = !!err && !this.canvas.querySelector("svg");
        const failed = this.canvas.hidden;
        view.requestMeasure();
        if (failed !== this.error) {
          this.error = failed;
          view.dispatch({ effects: refresh.of(null) });
        }
      },
    });
    return this.el;
  }
  dispose() {
    this.chart?.destroy();
    this.view = undefined;
  }
}

export function preview(follow: (address: string) => void) {
  let links: Map<number, Destination>;
  // Several references can share one definition. Remember which one was clicked.
  let editingReference: Destination | undefined;
  const images = new Map<number, ImagePreview>();
  const diagrams = new Map<number, Diagram>();
  const fences = new Map<number, number>();
  let tokens = new Map<string, ReturnType<typeof highlight>>();
  let header = "";
  let tree: Tree,
    plain = false;
  function draw(state: EditorState, tr?: Transaction) {
    const doc = state.doc;
    if (!tr || tr.docChanged) {
      const input = doc.toString();
      header = frontMatter(input);
      // Keep document offsets, but prevent metadata from producing headings or links.
      tree = markdown.parse(
        header.replace(/[^\n]/g, " ") + input.slice(header.length),
      );
      links = destinations(tree, doc);
    }
    if (editingReference !== undefined && tr) {
      const old = editingReference;
      const from = tr.changes.mapPos(old.from);
      editingReference = links.get(from);
      // A space or an unmatched parenthesis can temporarily break Markdown.
      // Keep the preview anchored to this edit, outside the upload index.
      if (
        !editingReference &&
        old.image &&
        old.url.from > old.from &&
        old.url.to < old.to
      ) {
        editingReference = {
          from,
          to: tr.changes.mapPos(old.to),
          image: true,
          url: {
            from: tr.changes.mapPos(old.url.from, -1),
            to: tr.changes.mapPos(old.url.to, 1),
          },
        };
      }
      const url = editingReference?.url;
      const range = state.selection.main;
      if (
        plain ||
        tr.isUserEvent("reload") ||
        !url ||
        range.from < url.from ||
        range.to > url.to
      )
        editingReference = undefined;
    }
    const dec: Range<Decoration>[] = [];
    let tooltip: Tooltip | null = null;
    const nextTokens = new Map<string, ReturnType<typeof highlight>>();
    const previousImages = new Map<number, ImagePreview>();
    for (const [pos, image] of images)
      previousImages.set(tr?.changes.mapPos(pos, 1) ?? pos, image);
    images.clear();
    const previous = new Map<number, Diagram>();
    for (const [pos, d] of diagrams)
      previous.set(tr?.changes.mapPos(pos, 1) ?? pos, d);
    diagrams.clear();
    fences.clear();
    const selected = (a: number, b: number) =>
      state.selection.ranges.some((r) => r.from <= b && r.to >= a);
    const hide = (a: number, b: number) => {
      if (b > a) dec.push(Decoration.replace({}).range(a, b));
    };
    const mark = (a: number, b: number, cls: string) => {
      if (b > a) dec.push(Decoration.mark({ class: cls }).range(a, b));
    };
    const replace = (
      a: number,
      b: number,
      kind: string,
      value: string,
      block = false,
    ) => {
      dec.push(
        Decoration.replace({
          widget: new Content(kind, value, block),
          block,
        }).range(a, b),
      );
    };
    const line = (pos: number, cls: string, indent = 0) =>
      dec.push(
        Decoration.line({
          class: cls,
          attributes: indent
            ? { style: "--quote-indent:" + indent }
            : undefined,
        }).range(doc.lineAt(pos).from),
      );
    const text = (a: number, b: number) => doc.sliceString(a, b);
    const highlighted = (value: string, language: string) => {
      const key = language + "\n" + value;
      const spans = tokens.get(key) ?? highlight(value, language);
      nextTokens.set(key, spans);
      return spans;
    };
    if (header && !plain) {
      const last = doc.lineAt(header.length).number;
      const editing = selected(0, header.length);
      for (let n = 1; n <= last; n++) {
        const row = doc.line(n);
        const boundary = n === 1 || n === last;
        line(row.from, "metadata" + (boundary && !editing ? " delimiter" : ""));
        if (boundary && !editing) hide(row.from, row.to);
      }
      for (const span of highlighted(header, "yaml")) dec.push(span);
    }
    const notes = new Map<string, { pos: number; text: string }>();
    const refs = new Map<string, number>();
    if (!plain)
      tree.iterate({
        enter({ name, from, to }) {
          if (name === "FencedCode" || name === "CodeBlock") return false;
          if (name === "Link") {
            const key = /^\[\^([^\]]+)\]$/.exec(text(from, to))?.[1];
            if (key && !refs.has(key)) refs.set(key, from);
          }
          if (name === "LinkReference" || name === "Paragraph") {
            const def = /^\[\^([^\]]+)\]:\s*(.+)/.exec(doc.lineAt(from).text);
            if (def) notes.set(def[1], { pos: from, text: def[2] });
          }
        },
      });
    for (const [key, note] of notes) {
      const start = refs.get(key);
      if (start !== undefined)
        dec.push(
          Decoration.widget({
            widget: new Jump("↩", start, "返回脚注引用", "backref"),
            side: 1,
          }).range(doc.lineAt(note.pos).to),
        );
    }
    const alerts = new Map<number, string>();
    const quoteMark = (from: number, to: number, inCode = false) => {
      const row = doc.lineAt(from);
      const start = text(row.from, from).trim() ? from : row.from;
      if ((inCode && !state.selection.main.empty) || !selected(start, to))
        hide(start, to + Number(text(to, to + 1) === " "));
    };
    tree.iterate({
      enter({ node, from, to, name }) {
        const active = selected(from, to);
        if (name === "FencedCode") {
          const info = node.getChild("CodeInfo");
          const parts = node.getChildren("CodeText");
          const value = parts.map((part) => text(part.from, part.to)).join("");
          const type = info
            ? text(info.from, info.to).trim().split(/\s+/)[0].toLowerCase()
            : "";
          if (type === "mermaid") {
            const d = previous.get(from) ?? new Diagram();
            previous.delete(from);
            diagrams.set(from, d);
            d.pos = from;
            d.update(value);
            if (!plain) {
              if (active || d.error)
                dec.push(
                  Decoration.widget({ widget: d, block: true, side: 1 }).range(
                    to,
                  ),
                );
              else
                dec.push(
                  Decoration.replace({ widget: d, block: true }).range(
                    from,
                    to,
                  ),
                );
            }
          } else {
            const spans = highlighted(value, type);
            for (const range of codeRanges(parts, spans)) dec.push(range);
            if (!plain) {
              for (const q of node.getChildren("QuoteMark"))
                quoteMark(q.from, q.to, true);
              const start = doc.lineAt(from),
                end = doc.lineAt(to);
              for (let i = start.number; i <= end.number; i++) {
                const cls =
                  i === start.number
                    ? " fence-start"
                    : i === end.number
                      ? " fence-end"
                      : "";
                line(doc.line(i).from, "code-line" + cls);
                if (!cls)
                  dec.push(
                    Decoration.line({
                      attributes: { "data-number": String(i - start.number) },
                    }).range(doc.line(i).from),
                  );
              }
              const close = node.getChildren("CodeMark")[1];
              if (close && to > start.to) {
                fences.set(start.to, to);
                dec.push(
                  Decoration.widget({
                    widget: new FoldCode(start.to, to),
                    side: -1,
                  }).range(start.to),
                );
              }
              if (!active) {
                hide(from, info?.from ?? start.to);
                if (close) hide(close.from, close.to);
              }
              dec.push(
                Decoration.widget({
                  widget: new CopyCode(value),
                  side: -2,
                }).range(start.to),
              );
            }
            return false;
          }
          if (active && !plain) {
            for (const q of node.getChildren("QuoteMark"))
              quoteMark(q.from, q.to, true);
            for (
              let i = doc.lineAt(from).number;
              i <= doc.lineAt(to).number;
              i++
            )
              line(doc.line(i).from, "editing");
          }
          return false;
        }
        if (plain) return;
        if (name === "Blockquote") {
          const first = doc.lineAt(from),
            last = doc.lineAt(to);
          const alert = /^>\s*\[!([\w-]+)\]/.exec(text(from, first.to));
          const indent = first.text.search(/\S|$/);
          let cls = "quote";
          if (alert) {
            const type = alert[1].toLowerCase();
            alerts.set(from + alert[0].indexOf("["), type);
            cls += " alert alert-" + type;
          }
          for (let i = first.number; i <= last.number; i++)
            line(
              doc.line(i).from,
              cls +
                (i === first.number ? " quote-start" : "") +
                (i === last.number ? " quote-end" : ""),
              indent,
            );
        }
        if (name === "TaskMarker") {
          replace(from, to, "task", text(from, to));
          return false;
        }
        if (name === "HorizontalRule" && !active) {
          line(from, "rule");
          hide(from, to);
          return false;
        }
        if (name === "Table") {
          dec.push(
            Decoration.replace({
              widget: new Table(from, text(from, to)),
              block: true,
            }).range(from, to),
          );
          return false;
        }
        if (name === "Image" || name === "HTMLTag" || name === "HTMLBlock") {
          for (let pos = from; pos < to;) {
            const image =
              links.get(pos) ??
              (editingReference?.from === pos ? editingReference : undefined);
            if (!image) break;
            const { from: start, to: end, url } = image;
            const row = doc.lineAt(start);
            // Lazy Markdown continuation lines can belong to a list even
            // when their source has no leading spaces.
            let item = node.parent;
            while (item && item.name !== "ListItem") item = item.parent;
            if (item && !text(row.from, start).trim()) {
              const parent = doc.lineAt(item.from);
              const indent = item.from - parent.from;
              if (/^ *[-+*] /.test(parent.text)) {
                dec.push(
                  Decoration.line({
                    class: "list-image",
                    attributes: { style: "--indent:" + Math.floor(indent / 2) },
                  }).range(row.from),
                );
                mark(row.from, start, "image-indent");
              }
            }
            const editing = state.selection.ranges.some(
              (r) => r.from < end && r.to > start,
            );
            const widget = previousImages.get(start) ?? new ImagePreview();
            images.set(start, widget);
            widget.update(
              start,
              text(start, end),
              text(url.from, url.to),
              editing,
              editing ||
                ((url.from < start || url.to > end) &&
                  selected(url.from, url.to)),
            );
            if (editing) {
              mark(start, end, "image-source");
              dec.push(Decoration.widget({ widget, side: 1 }).range(end));
            } else dec.push(Decoration.replace({ widget }).range(start, end));
            if (name !== "HTMLBlock") break;
            pos = end + text(end, to).search(/\S|$/);
          }
          return false;
        }
        if (name.startsWith("SetextHeading")) {
          const underline = node.getChild("HeaderMark")!;
          for (
            let i = doc.lineAt(from).number;
            i < doc.lineAt(underline.from).number;
            i++
          )
            line(doc.line(i).from, "heading h" + name.at(-1));
          if (!active) hide(underline.from, underline.to);
        }
        if (name.startsWith("ATXHeading")) {
          line(from, "heading h" + name.at(-1));
          if (!active) hide(from, Math.min(to, node.firstChild!.to + 1));
        }
        if (
          [
            "StrongEmphasis",
            "Emphasis",
            "Strikethrough",
            "InlineCode",
          ].includes(name)
        ) {
          mark(from, to, name);
          if (!active) {
            hide(from, node.firstChild!.to);
            hide(node.lastChild!.from, to);
          }
          if (name === "InlineCode") return false;
        }
        if (
          name === "Paragraph" &&
          !active &&
          /^\[toc\]$/i.test(text(from, to))
        ) {
          dec.push(
            Decoration.replace({
              widget: new Contents(outline(tree, doc)),
              block: true,
            }).range(from, to),
          );
          return false;
        }
        if (name === "Link" || name === "Autolink") {
          const foot = /^\[\^([^\]]+)\]$/.exec(text(from, to));
          if (foot) {
            const note = notes.get(foot[1]);
            if (note && !active && note.pos !== from)
              dec.push(
                Decoration.replace({
                  widget: new Jump(foot[1], note.pos, note.text, "footnote"),
                }).range(from, to),
              );
            return false;
          }
          const type = alerts.get(from);
          if (type) {
            if (!active)
              replace(
                from,
                to,
                "alert-title",
                type[0].toUpperCase() + type.slice(1),
              );
            return false;
          }
          const link = links.get(from);
          const editing = state.selection.ranges.some(
            (r) => r.from < to && r.to > from,
          );
          if (link)
            dec.push(
              Decoration.mark({
                class: editing ? "link" : "link editable",
                attributes: {
                  "data-start": String(from),
                  title: editing
                    ? "Ctrl+点击跳转"
                    : "点击编辑地址，Ctrl+点击跳转",
                },
              }).range(from, to),
            );
          else mark(from, to, "link");
          if (!editing) {
            hide(from, from + 1);
            const close = node.getChildren("LinkMark")[1];
            if (close) hide(close.from, to);
          }
          return;
        }
        if (name === "QuoteMark") quoteMark(from, to);
        if (
          name === "ListMark" &&
          /[-*+]/.test(text(from, to)) &&
          text(to, to + 1) === " "
        ) {
          const row = doc.lineAt(from);
          const indent = text(row.from, from).replace(/^(?: *> ?)*/, "").length;
          if (/^(?: *> ?)* *$/.test(text(row.from, from))) {
            const depth = Math.floor(indent / 2);
            dec.push(
              Decoration.line({
                class: "list-item depth-" + (depth % 3),
                attributes: { style: "--indent:" + depth },
              }).range(row.from),
            );
            // Keep indentation in the editable text run for pointer hit testing.
            mark(from - indent, to, "bullet");
          }
        }
        if (name === "InlineMath" || name === "DisplayMath") {
          const display = name === "DisplayMath",
            size = display ? 2 : 1;
          const block =
            display &&
            doc.lineAt(from).from === from &&
            doc.lineAt(to).to === to;
          const source = text(from + size, to - size);
          const range = state.selection.main;
          if (!state.selection.ranges.some((r) => r.from < to && r.to > from)) {
            replace(from, to, display ? "display" : "math", source, block);
          } else if (range.from > from && range.to < to) {
            mark(from, from + size, "math-delimiter");
            mark(from + size, to - size, "math-source");
            mark(to - size, to, "math-delimiter");
            if (source.trim())
              tooltip = mathTooltip(from, to, range.head, source, display);
          }
          return false;
        }
      },
    });
    tokens = nextTokens;
    for (const d of previous.values()) d.dispose();
    return { decorations: Decoration.set(dec, true), tooltip };
  }
  const field = StateField.define<{
    decorations: DecorationSet;
    tooltip: Tooltip | null;
  }>({
    create: (s) => draw(s),
    update(value, tr) {
      for (const e of tr.effects) if (e.is(toggle)) plain = e.value;
      if (
        !tr.docChanged &&
        !tr.selection &&
        !tr.effects.some((e) => e.is(toggle) || e.is(refresh))
      )
        return value;
      return draw(tr.state, tr);
    },
    provide: (f) => [
      EditorState.languageData.of((state, pos) => {
        const brackets = ["(", "[", "{", "（", "【", "《", "「", "『"];
        const node = tree.resolveInner(pos, -1);
        if (
          !plain &&
          pos >= header.length &&
          state.sliceDoc(pos - 1, pos) !== "\\" &&
          !["CodeText", "InlineCode", "FencedCode", "CodeBlock"].includes(
            node.name,
          ) &&
          node.parent?.name !== "FencedCode"
        )
          brackets.push("$");
        return [
          {
            closeBrackets: {
              brackets,
              before: ")]}）】》」』:;>,.，。；：！？$",
            },
          },
        ];
      }),
      EditorView.decorations.from(f, (value) => value.decorations),
      showTooltip.from(f, (value) => value.tooltip),
      tooltips({
        tooltipSpace: (view) => view.scrollDOM.getBoundingClientRect(),
      }),
    ],
  });
  return {
    field,
    author: author(
      () => tree,
      () => plain,
    ),
    codeSelection: codeSelection(
      () => tree,
      () => plain,
    ),
    folds(saved: number[]) {
      return saved.flatMap((from) =>
        fences.has(from) ? [{ from, to: fences.get(from)! }] : [],
      );
    },
    richPaste(pos: number) {
      const node = tree.resolveInner(pos, -1);
      return (
        !plain &&
        !["FencedCode", "CodeBlock", "InlineCode", "CodeText"].includes(
          node.name,
        ) &&
        node.parent?.name !== "FencedCode"
      );
    },
    links: () => links.values(),
    editLinks: EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0 || event.shiftKey) return false;
        const el = (event.target as Element).closest<HTMLElement>(
          event.ctrlKey || event.metaKey
            ? ".image, .link[data-start]"
            : ".image, .link.editable",
        );
        if (!el) return false;
        const link = links.get(
          el.dataset.start ? Number(el.dataset.start) : view.posAtDOM(el),
        );
        if (!link) return false;
        if ((event.ctrlKey || event.metaKey) && !link.image) {
          event.preventDefault();
          follow(view.state.sliceDoc(link.url.from, link.url.to));
          return true;
        }
        editingReference = link;
        event.preventDefault();
        view.dispatch({
          selection: { anchor: link.url.from, head: link.url.to },
          scrollIntoView: true,
        });
        view.focus();
        return true;
      },
    }),
    keys: [
      {
        key: "Enter",
        run(view: EditorView) {
          if (plain || view.composing) return false;
          const range = view.state.selection.main;
          for (const { url, from, to } of links.values()) {
            if (
              range.from >= url.from &&
              range.to <= url.to &&
              (editingReference?.from === from ||
                (url.from > from && url.to < to))
            ) {
              enter(view, to);
              return true;
            }
          }
          return false;
        },
      },
      ...writingKeys(
        () => tree,
        () => plain,
      ),
    ],
    headings: (doc: EditorState["doc"]) => outline(tree, doc),
    destroy() {
      for (const d of diagrams.values()) d.dispose();
      diagrams.clear();
      images.clear();
    },
  };
}
