import type { FlowchartModel as Model } from "pele/lazy";
import type {
  ElkNode,
  LayoutOptions,
  ElkExtendedEdge,
} from "elkjs/lib/elk-api.js";
export type Edge = Model["edges"][number];
export type Size = { width: number; height: number };

// Build an acyclic skeleton without reversing any of the original arrows.
export function order(m: Model): { sorted: string[]; back: Set<Edge> } {
  const ids = [
    ...new Set([...m.nodes.keys(), ...m.subgraphs.map((g) => g.id)]),
  ];
  function scan(edges: Edge[]) {
    const out = new Map(ids.map((id) => [id, [] as string[]]));
    const back = new Set<Edge>();
    for (const edge of edges) {
      const seen = new Set<string>(),
        queue = [edge.end];
      while (queue.length) {
        const v = queue.pop()!;
        if (seen.has(v)) continue;
        seen.add(v);
        if (v === edge.start) {
          back.add(edge);
          break;
        }
        queue.push(...out.get(v)!);
      }
      if (!back.has(edge)) out.get(edge.start)!.push(edge.end);
    }
    return { out, back };
  }
  let { out, back } = scan(m.edges);
  // A late branch can close two loops at the same fork. Prefer a shared
  // return channel when deferring that fork keeps the cut the same size.
  if (back.size > 1) {
    const forks = new Set([...back].map((e) => e.start));
    const degree = new Map<string, number>();
    for (const e of m.edges)
      degree.set(e.start, (degree.get(e.start) ?? 0) + 1);
    const rank = (e: Edge) =>
      Number(forks.has(e.start) && degree.get(e.start)! > 1);
    const alt = scan([...m.edges].sort((a, b) => rank(a) - rank(b)));
    if (
      alt.back.size === back.size &&
      new Set([...alt.back].map((e) => e.start)).size < forks.size
    )
      ({ out, back } = alt);
  }
  const incoming = new Map(ids.map((id) => [id, 0]));
  for (const targets of out.values())
    for (const t of targets) incoming.set(t, incoming.get(t)! + 1);
  const sorted: string[] = [];
  while (incoming.size) {
    const [id] = [...incoming].find(([, n]) => n === 0)!;
    sorted.push(id);
    incoming.delete(id);
    for (const t of out.get(id)!) incoming.set(t, incoming.get(t)! - 1);
  }
  return { sorted, back };
}
const sides: Record<string, string[]> = {
  TD: ["SOUTH", "NORTH", "EAST"],
  TB: ["SOUTH", "NORTH", "EAST"],
  BT: ["NORTH", "SOUTH", "EAST"],
  LR: ["EAST", "WEST", "SOUTH"],
  RL: ["WEST", "EAST", "SOUTH"],
};
const direction: Record<string, string> = {
  TD: "DOWN",
  TB: "DOWN",
  BT: "UP",
  LR: "RIGHT",
  RL: "LEFT",
};
function options(dir: string, top = 12): LayoutOptions {
  return {
    "elk.algorithm": "layered",
    "elk.direction": direction[dir],
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
    "elk.spacing.nodeNode": "18",
    "elk.layered.spacing.nodeNodeBetweenLayers": "24",
    "elk.layered.spacing.edgeNodeBetweenLayers": "12",
    "elk.spacing.edgeNode": "14",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "9",
    "elk.padding": "[top=" + top + ",left=12,bottom=12,right=12]",
  };
}
export function graph(
  m: Model,
  sizes: Map<string, Size>,
  labels: Size[],
  top: number,
  { sorted, back }: ReturnType<typeof order>,
): {
  root: ElkNode;
  groups: Map<string, Model["subgraphs"][number]>;
} {
  const dir = m.direction || "TB";
  const groups = new Map(m.subgraphs.map((g) => [g.id, g]));
  const parent = new Map<string, string>();
  for (const g of m.subgraphs) for (const n of g.nodes) parent.set(n, g.id);
  const root: ElkNode = {
    id: "root",
    children: [],
    edges: [],
    layoutOptions: {
      ...options(dir, top),
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    },
  };
  if (groups.size)
    delete root.layoutOptions!["elk.layered.cycleBreaking.strategy"];
  const nodes = new Map<string, ElkNode>();
  sorted.forEach((key, i) => {
    const group = groups.get(key);
    const size = sizes.get(key)!;
    const opt: LayoutOptions = { "elk.portConstraints": "FIXED_SIDE" };
    if (group)
      Object.assign(opt, options(group.dir || dir, size.height + 10), {
        "elk.nodeSize.constraints": "[MINIMUM_SIZE]",
        "elk.nodeSize.minimum":
          "(" +
          (dir === "TB" || dir === "BT" ? size.height + 16 : size.width) +
          "," +
          (dir === "TB" || dir === "BT" ? size.width : size.height + 16) +
          ")",
      });
    if (group) delete opt["elk.layered.cycleBreaking.strategy"];
    if (group) delete opt["elk.portConstraints"];
    nodes.set(key, {
      id: "n" + i,
      ...size,
      ports: [],
      layoutOptions: opt,
      ...(group ? { children: [] } : {}),
    });
  });
  for (const [key, node] of nodes) {
    const owner = nodes.get(parent.get(key)!) ?? root;
    owner.children!.push(node);
  }
  m.edges.forEach((e, i) => {
    const feedback = back.has(e);
    function port(id: string, index: number) {
      const n = nodes.get(id)!;
      const local =
        parent.get(e.start) === parent.get(e.end)
          ? groups.get(parent.get(id)!)?.dir
          : undefined;
      const side = sides[local || dir][feedback ? 2 : index];
      const pid = "p" + i + "_" + index;
      n.ports!.push({
        id: pid,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": side },
      });
      return pid;
    }
    const edge: ElkExtendedEdge = {
      id: "e" + i,
      sources: [port(e.start, 0)],
      targets: [port(e.end, 1)],
    };
    // ELK disallows MODEL_ORDER in compound graphs. Route a return
    // against its semantic direction, then restore it when drawing.
    if (groups.size && feedback)
      [edge.sources, edge.targets] = [edge.targets, edge.sources];
    if (e.text)
      edge.labels = [
        {
          ...labels[i],
          text: e.text,
          layoutOptions: { "elk.edgeLabels.placement": "CENTER" },
        },
      ];
    root.edges!.push(edge);
  });
  return { root, groups };
}

// Both levels of compound layout store edge geometry relative to its owner.
export function translate(edge: ElkExtendedEdge, x: number, y: number) {
  for (const s of edge.sections ?? [])
    for (const p of [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]) {
      p.x += x;
      p.y += y;
    }
  for (const l of edge.labels ?? []) {
    l.x! += x;
    l.y! += y;
  }
}
