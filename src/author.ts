import { EditorState } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";
import {
  autocompletion,
  startCompletion,
  acceptCompletion,
  completionStatus,
} from "@codemirror/autocomplete";
import type { SyntaxNode, Tree } from "@lezer/common";
import { markdown } from "./markdown";

const languages =
  "rust c cpp python javascript typescript bash json yaml toml markdown mermaid html css java go sql text".split(
    " ",
  );
const math =
  "frac sqrt sum prod int iint lim alpha beta gamma delta epsilon theta lambda pi rho sigma tau phi omega Delta Omega Sigma partial nabla cdot times pm leq geq neq approx infty rightarrow left right begin end text mathrm mathbf sin cos tan log ln exp hat vec overline binom".split(
    " ",
  );

function surround(mark: string): Command {
  return (view) => {
    const { state } = view,
      { from, to } = state.selection.main;
    const text = state.sliceDoc(from, to),
      n = mark.length;
    const unwrap =
      from >= n &&
      state.sliceDoc(from - n, from) === mark &&
      state.sliceDoc(to, to + n) === mark;
    const start = unwrap ? from - n : from + n;
    view.dispatch({
      changes: unwrap
        ? { from: from - n, to: to + n, insert: text }
        : { from, to, insert: mark + text + mark },
      selection: { anchor: start, head: start + text.length },
      userEvent: "input.format",
    });
    return true;
  };
}

const words = new Intl.Segmenter("zh", { granularity: "word" });

function bold(tree: () => Tree): Command {
  const selected = surround("**");
  return (view) => {
    const { doc, selection } = view.state;
    if (!selection.main.empty) return selected(view);
    const pos = selection.main.head;
    for (const side of [-1, 1] as const) {
      let node: SyntaxNode | null = tree().resolveInner(pos, side);
      while (node && node.name !== "StrongEmphasis") node = node.parent;
      if (node) {
        view.dispatch({
          changes: [
            { from: node.from, to: node.firstChild!.to },
            { from: node.lastChild!.from, to: node.to },
          ],
          userEvent: "input.format",
        });
        return true;
      }
    }

    const line = doc.lineAt(pos);
    const segments = words.segment(line.text);
    const offset = pos - line.from;
    // At a word boundary, prefer the word just typed.
    let word = segments.containing(offset - 1);
    if (!word?.isWordLike) word = segments.containing(offset);
    if (!word?.isWordLike) return true;
    const from = line.from + word.index;
    view.dispatch({
      changes: [
        { from, insert: "**" },
        { from: from + word.segment.length, insert: "**" },
      ],
      selection: { anchor: pos + 2 },
      userEvent: "input.format",
    });
    return true;
  };
}

function heading(level: number): Command {
  return (view) => {
    const row = view.state.doc.lineAt(view.state.selection.main.head);
    const before = /^#{1,6} +/.exec(row.text)?.[0] ?? "";
    const next = "#".repeat(level) + " ";
    view.dispatch({
      changes: {
        from: row.from,
        to: row.from + before.length,
        insert: before === next ? "" : next,
      },
      userEvent: "input.format",
    });
    return true;
  };
}
function link(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const label = view.state.sliceDoc(from, to) || "链接文字";
  const anchor = from + label.length + 3;
  view.dispatch({
    changes: { from, to, insert: "[" + label + "](https://)" },
    selection: { anchor, head: anchor + 8 },
    userEvent: "input.format",
  });
  return true;
}

export function author(tree: () => Tree, plain: () => boolean) {
  return [
    keymap.of([
      { key: "Mod-b", run: bold(tree) },
      { key: "Mod-i", run: surround("*") },
      { key: "Mod-Shift-x", run: surround("~~") },
      { key: "Mod-k", run: link },
      ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: "Mod-" + n, run: heading(n) })),
      {
        key: "Tab",
        run: (view) =>
          completionStatus(view.state) === "active" && acceptCompletion(view),
      },
    ]),
    autocompletion({
      override: [
        (ctx) => {
          const row = ctx.state.doc.lineAt(ctx.pos),
            pre = ctx.state.sliceDoc(row.from, ctx.pos);
          const code = /^(\s*(?:> *)*``` *)([\w+-]*)$/.exec(pre);
          if (code)
            return {
              from: ctx.pos - code[2].length,
              options: languages.map((label) => ({
                label,
                apply(view, _item, from, to) {
                  const line = view.state.doc.lineAt(to);
                  const closed =
                    line.number < view.state.doc.lines &&
                    !view.state.doc
                      .line(line.number + 1)
                      .text.replace(/^[ >]*/, "");
                  const prefix = /^\s*(?:> *)*/.exec(line.text)![0];
                  const after = from + label.length;
                  view.dispatch({
                    changes: { from, to, insert: label },
                    selection: {
                      anchor: closed ? after + 1 + prefix.length : after,
                    },
                    userEvent: "input.complete",
                  });
                },
              })),
            };
          const cmd = ctx.matchBefore(/\\[a-zA-Z]*$/);
          if (
            !cmd ||
            !["InlineMath", "DisplayMath"].includes(
              tree().resolveInner(ctx.pos, -1).name,
            )
          )
            return null;
          return {
            from: cmd.from,
            options: math.map((label) => ({ label: "\\" + label })),
            validFor: /^\\[a-zA-Z]*$/,
          };
        },
      ],
    }),
    EditorView.inputHandler.of((view, from, to, text) => {
      if (plain() || from !== to || text !== "`") return false;
      const row = view.state.doc.lineAt(from);
      const match = /^(\s*(?:> *)*)``$/.exec(row.text);
      if (!match || from !== row.to) return false;
      const here = tree().resolveInner(from, -1);
      for (let n: typeof here | null = here; n; n = n.parent)
        if (n.name === "FencedCode") return false;
      const prefix = match[1];
      view.dispatch({
        changes: { from, insert: "`\n" + prefix + "\n" + prefix + "```" },
        selection: { anchor: from + 1 },
        userEvent: "input.type",
      });
      startCompletion(view);
      return true;
    }),
    EditorState.transactionFilter.of((tr) => {
      if (plain() || !tr.docChanged || !tr.isUserEvent("delete")) return tr;
      const changes: { from: number; to: number; insert: string }[] = [];
      const affected = new Set<number>();
      const removed = new Map<number, number>();
      tr.changes.iterChanges((a, b, c) => {
        const before = tr.startState.doc;
        const line = before.lineAt(a);
        if (a === line.from && b > a && before.lineAt(b).from === b) {
          const first = /^(\s*)(\d+)[.)]\s/.exec(line.text);
          if (first) removed.set(c + first[1].length, Number(first[2]));
        }
        if (
          before.lineAt(a).number !== before.lineAt(b).number ||
          /^\s*\d+[.)]/.test(before.lineAt(a).text)
        )
          affected.add(c);
      });
      if (!affected.size) return tr;
      const doc = tr.newDoc;
      markdown.parse(doc.toString()).iterate({
        enter({ node, name, from, to }) {
          if (
            name !== "OrderedList" ||
            ![...affected].some((p) => p >= from - 1 && p <= to + 1)
          )
            return;
          let value =
            removed.get(from) ?? Number.parseInt(doc.sliceString(from, to), 10);
          for (const item of node.getChildren("ListItem")) {
            const marker = item.getChild("ListMark")!;
            const n = String(value++);
            if (doc.sliceString(marker.from, marker.to - 1) !== n)
              changes.push({ from: marker.from, to: marker.to - 1, insert: n });
          }
        },
      });
      return changes.length ? [tr, { changes, sequential: true }] : tr;
    }),
  ];
}
