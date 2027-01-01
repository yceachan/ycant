import { parser, GFM, InlineContext } from "@lezer/markdown";
import type { SyntaxNode, Tree } from "@lezer/common";
import { EditorSelection, type Text } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import type { Heading } from "./navigation";

// Only a closed YAML mapping at the very start can mask Markdown syntax.
export function frontMatter(text: string) {
  const match = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(
    text,
  );
  return match && /^[^#\s:][^:\n]*:(?:[ \t]|$)/m.test(match[1]) ? match[0] : "";
}

// Extend only the missing side of a delimiter next to a bracket or
// backtick. In particular, （**inner**） must keep its normal nesting.
function strongBoundary(before: string, after: string) {
  if (/[\p{L}\p{N}]/u.test(before) && /[\p{Ps}\p{Pi}`]/u.test(after))
    return "open";
  if (/[\p{Pe}\p{Pf}`]/u.test(before) && /[\p{L}\p{N}]/u.test(after))
    return "close";
  // A space before **MMU** still starts a new span.
  if (
    /[ \t\u3000]/.test(before) &&
    /^[\s\p{Pe}\p{Pf}。，、；：！？,.!?;:]?$/u.test(after)
  )
    return "spaced";
}

export const markdown = parser.configure([
  GFM,
  {
    defineNodes: ["InlineMath", "DisplayMath"],
    parseInline: [
      {
        name: "StrongBoundary",
        before: "Emphasis",
        parse(cx, next, pos) {
          if (next !== 42 || cx.char(pos + 1) !== 42 || cx.char(pos + 2) === 42)
            return -1;
          const side = strongBoundary(
            cx.slice(pos - 1, pos),
            cx.slice(pos + 2, pos + 3),
          );
          if (!side) return -1;
          const star = InlineContext.emphasisAsterisk;
          if (side === "spaced") {
            // Inner *emphasis* is still unresolved at this point.
            let index = cx.findOpeningDelimiter(star) ?? -1;
            for (; index >= 0; index--) {
              const open = cx.getDelimiterAt(index);
              if (open?.type === star && open.to - open.from === 2) break;
            }
            if (index < 0) return -1;
          }
          return cx.addDelimiter(star, pos, pos + 2, side !== "spaced", true);
        },
      },
      {
        name: "Math",
        parse(cx, next, pos) {
          if (next !== 36) return -1;
          const display = cx.char(pos + 1) === 36;
          const size = display ? 2 : 1;
          for (let i = pos + size; i < cx.end; i++) {
            if (cx.char(i) === 92) {
              i++;
              continue;
            }
            if (!display && cx.char(i) === 10) break;
            if (cx.char(i) === 36 && (!display || cx.char(i + 1) === 36)) {
              if (i === pos + size) return -1;
              return cx.addElement(
                cx.elt(display ? "DisplayMath" : "InlineMath", pos, i + size),
              );
            }
          }
          return -1;
        },
      },
    ],
  },
]);

// Marked uses CommonMark boundaries. Translate only matched extended pairs,
// leaving the source and literal stars in code untouched.
export function forMarked(source: string) {
  if (!source.includes("**")) return source;
  let start = 0,
    result = "";
  const boundary = (at: number) =>
    strongBoundary(source.charAt(at - 1), source.charAt(at + 2));
  markdown.parse(source).iterate({
    enter({ node, name, from, to }) {
      if (name !== "EmphasisMark" || source.slice(from, to) !== "**") return;
      const pair = node.parent!;
      const end = boundary(pair.to - 2);
      if (boundary(pair.from) !== "open" && end !== "close" && end !== "spaced")
        return;
      result +=
        source.slice(start, from) +
        (from === pair.from ? "<strong>" : "</strong>");
      start = to;
    },
  });
  return result + source.slice(start);
}

export function outline(tree: Tree, doc: Text) {
  const items: Heading[] = [];
  tree.iterate({
    enter({ node, name, from, to }) {
      if (!/^(ATX|Setext)Heading/.test(name)) return;
      if (node.parent?.name !== "Document") return;
      const text = doc
        .sliceString(from, to)
        .replace(/^#{1,6}\s*|\s+#+\s*$|\n[=-]+\s*$/g, "")
        .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1")
        .replace(/\*\*|`/g, "")
        .trim();
      if (!text) return;
      items.push({
        level: Number(name.at(-1)),
        pos: from,
        text,
      });
    },
  });
  return items;
}

export function writingKeys(tree: () => Tree, plain: () => boolean) {
  function command(action: string): Command {
    return (view) => {
      const { doc, selection } = view.state;
      if (
        plain() ||
        view.composing ||
        selection.ranges.length !== 1 ||
        !selection.main.empty
      )
        return false;
      const pos = selection.main.head,
        line = doc.lineAt(pos);
      const mark = tree().resolveInner(line.from + line.text.search(/\S|$/), 1);
      if (mark.name === "QuoteMark" && action !== "Backspace") {
        let node: SyntaxNode | null = tree().resolveInner(pos, -1);
        while (node && node.name !== "FencedCode" && node.name !== "Blockquote")
          node = node.parent;
        const fence = node?.name === "FencedCode" ? node : null;
        const opening = fence && doc.lineAt(fence.from);
        const quote = /^(?:[ \t]*> ?)+/.exec(opening?.text ?? line.text)?.[0];
        if (!quote || pos < line.from + quote.length) return false;
        const start = line.from + quote.length;
        const body = line.text.slice(quote.length);
        if (action === "Enter") {
          if (!fence && !body.trim()) {
            view.dispatch({
              changes: { from: line.from, to: line.to },
              userEvent: "delete.backward",
            });
            return true;
          }
          const indent = /^\s*/.exec(doc.sliceString(start, pos))![0];
          const prefix = quote.endsWith(">") ? quote + " " : quote;
          view.dispatch(view.state.replaceSelection("\n" + prefix + indent), {
            scrollIntoView: true,
            userEvent: "input",
          });
          return true;
        }
      }
      if (
        action === "Enter" &&
        line.text === "$$" &&
        pos === line.to &&
        mark.name === "Paragraph"
      ) {
        view.dispatch({
          changes: { from: pos, insert: "\n\n$$" },
          selection: { anchor: pos + 1 },
          scrollIntoView: true,
        });
        return true;
      }
      const m = /^( *)([-+*]|\d+[.)]) (\[[ xX]\] )?(.*)$/.exec(line.text);
      if (
        !m ||
        mark.name !== "ListMark" ||
        pos < line.from + m[1].length + m[2].length + 1
      )
        return false;
      const prefix = m[1] + m[2] + " " + (m[3] ?? "");
      if (action === "Shift-Enter") {
        view.dispatch(view.state.replaceSelection("\n" + m[1] + "  "), {
          scrollIntoView: true,
          userEvent: "input",
        });
        return true;
      }
      if (action === "Escape") {
        if (m[4].trim()) return false;
        const from = line.from + m[1].length;
        view.dispatch({
          changes: { from, to: line.to },
          selection: { anchor: from },
          userEvent: "delete.backward",
        });
        return true;
      }
      if (action === "Enter" && m[4].trim()) {
        let number = Number.parseInt(m[2], 10);
        const marker = Number.isNaN(number)
          ? m[2]
          : String(++number) + m[2].at(-1);
        const insert = "\n" + m[1] + marker + " " + (m[3] ? "[ ] " : "");
        const changes = [{ from: pos, to: pos, insert }];
        if (!Number.isNaN(number)) {
          for (
            let next = mark.parent!.nextSibling;
            next;
            next = next.nextSibling
          ) {
            const at = next.getChild("ListMark");
            if (at)
              changes.push({
                from: at.from,
                to: at.to - 1,
                insert: String(++number),
              });
          }
        }
        view.dispatch({
          changes,
          selection: { anchor: pos + insert.length },
          scrollIntoView: true,
          userEvent: "input",
        });
        return true;
      }
      if (action === "Backspace" && pos !== line.from + prefix.length)
        return false;
      const item = mark.parent!;
      const deeper = action === "Tab";
      if (deeper && !item.prevSibling) return true;
      if (!deeper && !m[1]) {
        if (action === "Shift-Tab") return true;
        view.dispatch({
          changes: { from: line.from, to: line.from + prefix.length },
          userEvent: "delete.backward",
        });
        return true;
      }
      const end = doc.lineAt(item.to).number;
      const changes = [];
      for (let i = line.number; i <= end; i++) {
        const row = doc.line(i);
        if (!row.length) continue;
        changes.push(
          deeper
            ? { from: row.from, insert: "  " }
            : {
                from: row.from,
                to: row.from + Math.min(2, row.text.search(/\S|$/)),
              },
        );
      }
      const change = view.state.changes(changes);
      view.dispatch({
        changes: change,
        selection: EditorSelection.cursor(change.mapPos(pos, 1)),
        scrollIntoView: true,
        userEvent: "input.indent",
      });
      return true;
    };
  }
  return [
    "Enter",
    "Shift-Enter",
    "Escape",
    "Tab",
    "Shift-Tab",
    "Backspace",
  ].map((key) => ({
    key,
    run: command(key),
  }));
}
