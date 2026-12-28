import { WidgetType, Decoration, EditorView, keymap } from "@codemirror/view";
import { EditorState, type Range, type Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { Copy, Check, createElement } from "lucide";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);

function fenceAt(tree: Tree, doc: Text, pos: number) {
  let node: SyntaxNode | null = tree.resolveInner(
    pos,
    pos < doc.length && pos === doc.lineAt(pos).from ? 1 : -1,
  );
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node) return;
  const open = doc.lineAt(node.from);
  const close = node.getChildren("CodeMark")[1];
  const last = close
    ? doc.lineAt(close.from).number - 1
    : doc.lineAt(node.to).number;
  if (last <= open.number) return { node, from: open.to, to: open.to };
  const to = close ? doc.line(last).to : node.to;
  const from = node.getChild("CodeText")?.from ?? to;
  return { node, from, to };
}

export function codeSelection(tree: () => Tree, plain: () => boolean) {
  return [
    keymap.of([
      {
        key: "Mod-a",
        run(view) {
          const {
            doc,
            selection: { main },
          } = view.state;
          const fence = fenceAt(tree(), doc, main.head);
          if (!fence || main.from < fence.node.from || main.to > fence.node.to)
            return false;
          view.dispatch({
            selection: { anchor: fence.from, head: fence.to },
            userEvent: "select",
          });
          return true;
        },
      },
    ]),
    EditorState.transactionFilter.of((tr) => {
      if (
        !tr.isUserEvent("select.pointer") ||
        !tr.selection ||
        tr.selection.main.empty
      )
        return tr;
      const { anchor, head } = tr.selection.main;
      const fence = fenceAt(tree(), tr.startState.doc, anchor);
      if (!fence || anchor < fence.from || anchor > fence.to) return tr;
      const end = Math.max(fence.from, Math.min(head, fence.to));
      return end === head ? tr : [tr, { selection: { anchor, head: end } }];
    }),
    EditorView.clipboardOutputFilter.of((text, state) => {
      const { from, to } = state.selection.main;
      if (plain() || from === to) return text;
      const fence = fenceAt(tree(), state.doc, from);
      if (!fence || from < fence.from || to > fence.to) return text;
      // Skip quote prefixes between disjoint CodeText spans.
      return fence.node
        .getChildren("CodeText")
        .filter((part) => part.to > from && part.from < to)
        .map((part) =>
          state.sliceDoc(Math.max(from, part.from), Math.min(to, part.to)),
        )
        .join("");
    }),
  ];
}

export function highlight(code: string, language: string) {
  const tokens: Range<Decoration>[] = [];
  if (!language || !lowlight.registered(language)) return tokens;
  let pos = 0;
  function walk(nodes: ReturnType<typeof lowlight.highlight>["children"]) {
    for (const n of nodes) {
      const start = pos;
      if (n.type === "text") pos += n.value.length;
      if (n.type === "element") {
        walk(n.children);
        const cls = n.properties.className;
        if (pos > start && Array.isArray(cls))
          tokens.push(
            Decoration.mark({ class: cls.join(" ") }).range(start, pos),
          );
      }
    }
  }
  walk(lowlight.highlight(language, code).children);
  return tokens.sort((a, b) => a.from - b.from);
}

// Quoted fences split the code at each ">" prefix. Highlight the joined
// text once, then split multiline tokens around those source gaps.
export function* codeRanges(parts: SyntaxNode[], spans: Range<Decoration>[]) {
  let offset = 0,
    first = 0;
  for (const part of parts) {
    const end = offset + part.to - part.from;
    while (first < spans.length && spans[first].to <= offset) first++;
    for (let i = first; i < spans.length && spans[i].from < end; i++) {
      const { from, to, value } = spans[i];
      if (to > offset)
        yield value.range(
          part.from + Math.max(from - offset, 0),
          part.from + Math.min(to, end) - offset,
        );
    }
    offset = end;
  }
}

export class CopyCode extends WidgetType {
  constructor(readonly value: string) {
    super();
  }
  eq(other: CopyCode) {
    return other.value === this.value;
  }
  toDOM() {
    const button = document.createElement("button");
    button.className = "copy";
    button.title = "复制代码";
    button.setAttribute("aria-label", button.title);
    button.append(createElement(Copy));
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(this.value);
        button.replaceChildren(createElement(Check), "已复制");
      } catch {
        button.replaceChildren("复制失败");
      }
      setTimeout(() => button.replaceChildren(createElement(Copy)), 1600);
    };
    return button;
  }
}
