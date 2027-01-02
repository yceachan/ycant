import type {
  ELK,
  ElkNode,
  ElkExtendedEdge,
  LayoutOptions,
  ElkShape,
} from "elkjs/lib/elk-api.js";
import type { FlowchartModel as Model } from "pele/lazy";
import { type Edge, translate } from "./graph.js";
import type { Label } from "./text.js";

// Contract top-level groups and follow the unique forward path. The
// original node ids identify the entry and exit ports of each group.
export function series(m: Model, back: Set<Edge>) {
  if (m.subgraphs.length < 2) return;
  const owner = new Map<string, string>();
  for (const g of m.subgraphs) {
    for (const id of g.nodes) {
      if (!m.nodes.has(id) || owner.has(id)) return;
      owner.set(id, g.id);
    }
  }
  if (owner.size !== m.nodes.size || m.subgraphs.some((g) => owner.has(g.id)))
    return;
  const next = new Map<string, number>();
  const incoming = new Map<string, number>();
  let loop: { index: number; from: string; to: string } | undefined;
  const local = new Map(m.subgraphs.map((g) => [g.id, [] as number[]]));
  for (const [i, e] of m.edges.entries()) {
    const a = owner.get(e.start),
      b = owner.get(e.end);
    if (!a || !b) return;
    if (a === b) {
      local.get(a)!.push(i);
      continue;
    }
    if (back.has(e)) {
      if (loop !== undefined) return;
      loop = { index: i, from: a, to: b };
    } else {
      if (next.has(a) || incoming.has(b)) return;
      next.set(a, i);
      incoming.set(b, i);
    }
  }
  const order: string[] = [],
    links: number[] = [];
  let head = m.subgraphs.find((g) => !incoming.has(g.id))?.id;
  while (head) {
    order.push(head);
    const i = next.get(head);
    if (i === undefined) break;
    links.push(i);
    head = owner.get(m.edges[i].end);
  }
  if (order.length !== m.subgraphs.length) return;
  if (loop) {
    const e = m.edges[loop.index];
    if (
      m.edges[incoming.get(loop.from)!]?.end !== e.start ||
      m.edges[next.get(loop.to)!]?.start !== e.end
    )
      return;
  }
  const reverse = m.direction === "BT" || m.direction === "RL";
  if (reverse) {
    order.reverse();
    links.reverse();
  }
  const across = new Set<string>();
  if (m.direction === "TB" || m.direction === "BT")
    for (const g of m.subgraphs)
      if (g.nodes.length > 1 && (g.dir === "LR" || g.dir === "RL"))
        for (const n of g.nodes) across.add(n);
  return {
    order,
    links,
    local,
    loop,
    reverse,
    across,
    edges: m.edges as Edge[],
  };
}

type Series = NonNullable<ReturnType<typeof series>>;

async function interiors(
  elk: ELK,
  root: ElkNode,
  local: Series["local"],
  key: (n: ElkNode) => string,
) {
  const edges = root.edges!;

  // One worker call for all independent interiors. Exclude cross-group ports:
  // even an unconnected fixed port can shift a layer or a label.
  const inner = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.hierarchyHandling": "SEPARATE_CHILDREN",
    },
    children: root.children!.map((g) => {
      const own = local.get(key(g))!.map((i) => edges[i]);
      const ports = new Set(own.flatMap((e) => [...e.sources, ...e.targets]));
      const children = g.children!.map((n) => ({
        ...n,
        ports: n.ports!.filter((p) => ports.has(p.id)),
      }));

      const options: LayoutOptions = {
        ...g.layoutOptions,
        "elk.padding": "[top=0,left=0,bottom=0,right=0]",
        "elk.separateConnectedComponents": "false",
      };
      delete options["elk.nodeSize.constraints"];
      delete options["elk.nodeSize.minimum"];
      return {
        id: g.id,
        layoutOptions: options,
        children,
        edges: own,
      };
    }),
  });
  return new Map(inner.children!.map((g) => [key(g), g]));
}

export async function arrange(
  elk: ELK,
  root: ElkNode,
  keys: string[],
  plan: Series,
  labels: Map<string, Label>,
  top: number,
) {
  const { order, links, loop, reverse } = plan;
  const key = (n: ElkNode) => keys[Number(n.id.slice(1))];
  const direction = root.layoutOptions!["elk.direction"];
  const vertical = direction === "DOWN" || direction === "UP";

  // Cross-axis, then direction of travel (always in increasing screen coordinates).
  const [x, y, w, h] = vertical
    ? (["x", "y", "width", "height"] as const)
    : (["y", "x", "height", "width"] as const);
  const point = (u: number, v: number) =>
    vertical ? { x: u, y: v } : { x: v, y: u };
  const edges = root.edges!;
  const byId = await interiors(elk, root, plan.local, key);
  const centerOf = (n: ElkNode) => n[x]! + n[w]! / 2;
  const margin = 12;
  const rows = order.map((id, i) => {
    const g = byId.get(id)!;
    const nodes = new Map(g.children!.map((n) => [key(n), n]));
    const before = plan.edges[links[i - 1]],
      after = plan.edges[links[i]];
    const entry = before && nodes.get(reverse ? before.start : before.end);
    const exit = after && nodes.get(reverse ? after.end : after.start);
    const title = labels.get(id)!;
    const length = vertical
      ? title.height + 16 + g[h]! + margin
      : Math.max(g[h]!, title.width) + 2 * margin;
    return {
      g,
      length,
      entry,
      exit,
      title,
      center: centerOf(entry ?? exit!),
    };
  });
  const feedback = loop && edges[loop.index];
  const ends = loop
    ? [order.indexOf(loop.from), order.indexOf(loop.to)].sort((a, b) => a - b)
    : [];
  const [start, end] = ends;
  const offset = feedback
    ? Math.min(24, rows[start].exit![w]! / 4, rows[end].entry![w]! / 4)
    : 0;
  // Only the two external segments must be clear. Inner edges between
  // distinct entry and exit nodes stay exactly where ELK routed them.
  for (const [i, { g, entry, exit, center }] of rows.entries()) {
    if (exit && centerOf(exit) !== center) return;
    const first = entry?.[y] ?? 0;
    const last = exit ? exit[y]! + exit[h]! : g[h]!;
    if (entry && exit && entry !== exit && first >= last) return;
    const blocked = (left: number, right: number, lo: number, hi: number) =>
      right >= center - 4 &&
      left <= center + 4 + (ends.includes(i) ? offset : 0) &&
      (lo < first || hi > last);
    const box = (n: ElkShape) =>
      blocked(n[x]!, n[x]! + n[w]!, n[y]!, n[y]! + n[h]!);
    if (g.children!.some(box)) return;
    for (const e of g.edges!) {
      if (e.labels?.some(box)) return;
      for (const s of e.sections!) {
        const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
        for (let j = 1; j < pts.length; j++) {
          const a = pts[j - 1],
            b = pts[j];
          if (
            blocked(
              Math.min(a[x], b[x]),
              Math.max(a[x], b[x]),
              Math.min(a[y], b[y]),
              Math.max(a[y], b[y]),
            )
          )
            return;
        }
      }
    }
  }
  const near = vertical ? margin : top;
  const axis =
    near +
    Math.max(
      ...rows.map(({ center, title }, i) =>
        vertical
          ? Math.max(center + margin, i ? title.width + 2 * margin : 0)
          : center + title.height + 16,
      ),
      ...links.map((i) => (edges[i].labels?.[0]?.[w] ?? 0) + 8),
    );
  const far = rows.map(({ g, center, title }) =>
    Math.max(
      axis + g[w]! - center + margin,
      vertical ? near + title.width + 2 * margin : 0,
    ),
  );
  // Align the outer borders up to the return lane. End groups can
  // overhang it because the return turns in the gaps between groups.
  const outside = Math.max(...far);
  const shared =
    feedback && end > start + 1
      ? Math.max(...far.slice(start + 1, end))
      : outside;
  const centers = new Map<string, number>();
  const routed: ElkExtendedEdge[] = [];
  const gaps = links.map((i) =>
    Math.max(24, (edges[i].labels?.[0]?.[h] ?? 0) + 16),
  );
  if (feedback?.labels) {
    const span =
      rows.slice(start + 1, end).reduce((sum, row) => sum + row.length, 0) +
      gaps.slice(start, end).reduce((a, b) => a + b, 0);
    gaps[start] += Math.max(0, feedback.labels[0][h]! + 16 - span);
  }
  let cursor = vertical ? top : margin;
  for (const [i, { g, center, title, length }] of rows.entries()) {
    const dx = vertical ? axis - center - near : margin;
    const dy = vertical ? title.height + 16 : axis - center - near;
    for (const n of g.children!) {
      n.x! += dx;
      n.y! += dy;
    }
    for (const e of g.edges!) {
      translate(e, dx, dy);
      routed.push(e);
    }
    g[x] = near;
    g[y] = cursor;
    g[w] = Math.max(shared, far[i]) - near;
    g[h] = length;
    centers.set(g.id, g.x! + margin + title.width / 2);
    cursor += g[h]!;
    if (i === links.length) break;
    const l = edges[links[i]].labels?.[0];
    const gap = gaps[i];
    if (l)
      Object.assign(l, point(axis - 8 - l[w]!, cursor + (gap - l[h]!) / 2));
    cursor += gap;
  }
  function terminal(i: number, after: boolean, shift = 0) {
    const { g, entry, exit } = rows[i];
    const a = after ? exit! : entry!;
    return point(axis + shift, g[y]! + a[y]! + (after ? a[h]! : 0));
  }
  function connect(e: ElkExtendedEdge, pts: ReturnType<typeof point>[]) {
    if (reverse) pts.reverse();
    routed.push({
      ...e,
      container: "root",
      sections: [
        {
          id: e.id + "_s0",
          startPoint: pts[0],
          endPoint: pts.at(-1)!,
          bendPoints: pts.slice(1, -1),
        },
      ],
    });
  }
  links.forEach((index, i) =>
    connect(edges[index], [terminal(i, true), terminal(i + 1, false)]),
  );
  let extent = outside;
  if (feedback) {
    const a = terminal(start, true, offset),
      b = terminal(end, false, offset);
    const lane = Math.max(axis + offset, shared) + 16;
    const first = rows[start].g[y]! + rows[start].g[h]! + 10;
    const last = rows[end].g[y]! - 10;
    const adjacent = end === start + 1;
    connect(
      feedback,
      adjacent
        ? [a, b]
        : [
            a,
            point(a[x], first),
            point(lane, first),
            point(lane, last),
            point(b[x], last),
            b,
          ],
    );
    const l = feedback.labels?.[0];
    const outer = adjacent ? a[x] : lane;
    if (l) Object.assign(l, point(outer + 8, (first + last - l[h]!) / 2));
    extent = Math.max(extent, outer + 8 + (l?.[w] ?? 0));
  }
  const layout: ElkNode = {
    id: "root",
    children: rows.map((r) => r.g),
    edges: routed,
    [w]: extent + margin,
    [h]: cursor + margin,
  };
  return { layout, centers };
}
