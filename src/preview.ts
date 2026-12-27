import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import {
  StateField,
  StateEffect,
  type EditorState,
  type Range,
  type Transaction,
} from "@codemirror/state";
import { parser, GFM } from "@lezer/markdown";
import type { Tree } from "@lezer/common";
import { mount } from "pele-elk-enhance";
import { invoke } from "@tauri-apps/api/core";
import { marked } from "marked";
import DOMPurify from "dompurify";
import katex from "katex";

const markdown = parser.configure(GFM);
export const toggle = StateEffect.define<boolean>();
const refresh = StateEffect.define<null>();
function enter(view: EditorView, pos: number) {
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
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
    return this.kind === other.kind && this.value === other.value;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = "preview " + this.kind;
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      enter(view, view.posAtDOM(el));
    });
    if (this.kind === "math")
      katex.render(this.value, el, {
        displayMode: this.block,
        throwOnError: false,
        trust: false,
      });
    if (this.kind === "table")
      el.innerHTML = DOMPurify.sanitize(
        marked.parse(this.value, { async: false }),
        {
          ALLOWED_TAGS: [
            "table",
            "thead",
            "tbody",
            "tr",
            "th",
            "td",
            "em",
            "strong",
            "code",
            "del",
            "br",
          ],
          ALLOWED_ATTR: ["align"],
        },
      );
    if (this.kind === "code") {
      const pre = document.createElement("pre");
      pre.textContent = this.value;
      el.append(pre);
    }
    if (this.kind === "image") {
      const label = this.value.match(/^!\[([^\]]*)\]/)?.[1] || "图片";
      el.textContent = "▧ " + label;
      const name = this.value.match(/\]\(([^)]+)\)/)?.[1];
      if (name && !/^(?:[a-z]+:|\/|\\)/i.test(name)) {
        invoke<ArrayBuffer>("local_image", { name })
          .then((data) => {
            const img = new Image();
            img.alt = label;
            const url = URL.createObjectURL(new Blob([data]));
            img.onload = () => {
              URL.revokeObjectURL(url);
              el.replaceChildren(img);
              view.requestMeasure();
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              el.title = "图片解码失败";
            };
            img.src = url;
          })
          .catch((e) => (el.title = String(e)));
      } else el.title = "外部图片已隔离";
    }
    return el;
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
  zoom = 1;
  constructor() {
    super();
    this.el.className = "preview diagram";
    this.message.className = "diagnostic";
    this.el.append(this.canvas, this.message);
    this.el.addEventListener("mousedown", (e) => {
      if ((e.target as Element).closest("button")) return;
      e.preventDefault();
      if (this.view) enter(this.view, this.view.state.doc.lineAt(this.pos).to);
    });
    const tools = document.createElement("aside");
    for (const [name, factor] of [
      ["−", 0.8],
      ["+", 1.25],
    ] as const) {
      const button = document.createElement("button");
      button.textContent = name;
      button.onclick = () => {
        this.zoom = Math.min(4, Math.max(0.25, this.zoom * factor));
        this.chart?.setZoom(this.zoom);
        this.view?.requestMeasure();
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

export function preview() {
  const diagrams = new Map<number, Diagram>();
  let tree: Tree,
    plain = false;
  function draw(state: EditorState, tr?: Transaction) {
    const doc = state.doc;
    if (!tr || tr.docChanged) tree = markdown.parse(doc.toString());
    const dec: Range<Decoration>[] = [];
    const previous = new Map<number, Diagram>();
    for (const [pos, d] of diagrams)
      previous.set(tr?.changes.mapPos(pos, 1) ?? pos, d);
    diagrams.clear();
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
    const line = (pos: number, cls: string) =>
      dec.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from));
    const text = (a: number, b: number) => doc.sliceString(a, b);
    tree.iterate({
      enter({ node, from, to, name }) {
        const active = selected(from, to);
        if (name === "FencedCode") {
          const info = node.getChild("CodeInfo"),
            body = node.getChild("CodeText");
          const value = body ? text(body.from, body.to) : "";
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
          } else if (!active && !plain) replace(from, to, "code", value, true);
          if (active && !plain)
            for (
              let i = doc.lineAt(from).number;
              i <= doc.lineAt(to).number;
              i++
            )
              line(doc.line(i).from, "editing");
          return false;
        }
        if (plain) return;
        if (name === "Table" && !active) {
          replace(from, to, "table", text(from, to), true);
          return false;
        }
        if (name === "Image") {
          if (!active) replace(from, to, "image", text(from, to));
          return false;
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
        if (name === "Link") {
          mark(from, to, "link");
          if (!active) {
            hide(from, from + 1);
            const close = node.getChildren("LinkMark")[1];
            if (close) hide(close.from, to);
          }
          return false;
        }
        if (name === "QuoteMark") {
          line(from, "quote");
          if (!selected(from, doc.lineAt(from).to)) hide(from, to);
        }
        if (name === "ListMark" && /[-*+]/.test(text(from, to)))
          mark(from, to, "bullet");
        if (name === "Paragraph") {
          const s = text(from, to);
          for (const match of s.matchAll(
            /\$\$([\s\S]+?)\$\$|(?<![\\$])\$([^$\n]+?)\$/g,
          )) {
            const a = from + match.index!,
              b = a + match[0].length;
            const at = tree.resolveInner(a, 1);
            if (at.name !== "Paragraph" || selected(a, b)) continue;
            replace(
              a,
              b,
              "math",
              match[1] ?? match[2],
              match[1] != null && a === from && b === to,
            );
          }
        }
      },
    });
    for (const d of previous.values()) d.dispose();
    return Decoration.set(dec, true);
  }
  const field = StateField.define<DecorationSet>({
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
    provide: (f) => EditorView.decorations.from(f),
  });
  return {
    field,
    destroy() {
      for (const d of diagrams.values()) d.dispose();
      diagrams.clear();
    },
  };
}
