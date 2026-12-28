import { WidgetType, Decoration } from "@codemirror/view";
import type { Range } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { Copy, Check, createElement } from "lucide";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);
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
