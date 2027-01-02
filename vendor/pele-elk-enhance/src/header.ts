import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { Label } from "./text.js";

// An edge entering a compound node can pass straight through its title.
// Work in absolute coordinates, choosing the nearest free span in the header.
export function headers(
  layout: ElkNode,
  root: ElkNode,
  keys: string[],
  labels: Map<string, Label>,
) {
  const origins = new Map<string, { x: number; y: number }>();
  const groups: ElkNode[] = [];
  function visit(n: ElkNode, x: number, y: number) {
    x += n.x ?? 0;
    y += n.y ?? 0;
    origins.set(n.id, { x, y });
    if (n !== layout && n.children) groups.push(n);
    for (const child of n.children ?? []) visit(child, x, y);
  }
  visit(layout, 0, 0);
  const segments = [];
  for (const edge of layout.edges!) {
    const origin = origins.get(
      (edge as typeof edge & { container: string }).container,
    )!;
    for (const s of edge.sections ?? []) {
      const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i];
        segments.push({
          left: origin.x + Math.min(a.x, b.x),
          right: origin.x + Math.max(a.x, b.x),
          top: origin.y + Math.min(a.y, b.y),
          bottom: origin.y + Math.max(a.y, b.y),
        });
      }
    }
  }
  const centers = new Map<string, number>();
  let retry = false;
  for (const g of groups) {
    const { x, y } = origins.get(g.id)!;
    const label = labels.get(keys[Number(g.id.slice(1))])!;
    let spans = [[x + 6, x + g.width! - 6]];
    for (const s of segments) {
      if (s.bottom <= y + 1 || s.top >= y + label.height + 10) continue;
      spans = spans
        .flatMap(([l, r]) => [
          [l, Math.min(r, s.left - 6)],
          [Math.max(l, s.right + 6), r],
        ])
        .filter(([l, r]) => r > l);
    }
    const center = x + g.width! / 2;
    const [a, b] = spans.sort(([l, r], [a, b]) => b - a - (r - l))[0] ?? [x, x];
    centers.set(
      g.id,
      Math.max(a + label.width / 2, Math.min(b - label.width / 2, center)),
    );
    if (b - a < label.width) {
      function enlarge(n: ElkNode) {
        if (n.id === g.id) {
          const opt = n.layoutOptions!;
          const free = spans.find(([l]) => l === x + 6);
          const extra = label.width - (free ? free[1] - free[0] : 0) + 8;
          opt["elk.padding"] = opt["elk.padding"].replace(
            /left=(\d+)/,
            (_, v) => "left=" + Math.ceil(Number(v) + extra),
          );
        } else n.children?.forEach(enlarge);
      }
      enlarge(root);
      retry = true;
    }
  }
  return { centers, retry };
}
