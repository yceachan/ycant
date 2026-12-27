import type { Transaction } from "@codemirror/state";

// CodeMirror addresses the text with one position per line separator.
// Keep the actual separator at each boundary in a parallel string.
export class Source {
  readonly bom: string;
  readonly initial: string;
  private raw: string;
  private readonly separator: string;
  constructor(readonly original: string) {
    this.bom = original.startsWith("\ufeff") ? "\ufeff" : "";
    this.raw = original.slice(this.bom.length);
    this.initial = this.raw.replace(/\r\n?/g, "\n");
    this.separator = this.raw.match(/\r\n?|\n/)?.[0] ?? "\n";
  }
  update(tr: Transaction) {
    if (!tr.docChanged) return;
    if (tr.newDoc.toString() === this.initial) {
      this.raw = this.original.slice(this.bom.length);
      return;
    }
    const starts = [0];
    for (const m of this.raw.matchAll(/\r\n?|\n/g))
      starts.push(m.index! + m[0].length);
    const at = (p: number) => {
      const line = tr.startState.doc.lineAt(p);
      return starts[line.number - 1] + p - line.from;
    };
    let next = "",
      last = 0;
    tr.changes.iterChanges((from, to, _a, _b, insert) => {
      next +=
        this.raw.slice(last, at(from)) +
        insert.sliceString(0, insert.length, this.separator);
      last = at(to);
    });
    this.raw = next + this.raw.slice(last);
  }
  get text() {
    return this.bom + this.raw;
  }
}
