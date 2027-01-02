import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import { headers } from "./header.js";
import type { FlowchartModel as Model } from "pele/lazy";
import ELK, { type ElkNode, type ElkPoint } from "elkjs/lib/elk-api.js";
import { series, arrange } from "./series.js";
import { graph, order, translate } from "./graph.js";
import { measure, bounds, esc, font, type Label } from "./text.js";
let elk: InstanceType<typeof ELK>;
function style(items: string[]) {
  const result: Record<string, string> = {};
  for (const item of items) {
    const [key, value] = item.split(":").map((v) => v.trim());
    if (
      ["stroke", "fill", "color"].includes(key) &&
      /^(#[a-f\d]{3,8}|[a-z]+|rgba?\([\d,.% ]+\))$/i.test(value)
    )
      result[key] = value;
    if (
      ["stroke-width", "stroke-dasharray"].includes(key) &&
      /^[\d., ]+(px)?$/.test(value)
    )
      result[key] = value;
  }
  return result;
}
type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
  type?: string;
};
function shape({ x, y, width: w, height: h, type }: Box) {
  const cx = x + w / 2,
    cy = y + h / 2;
  if (type === "diamond")
    return (
      '<polygon points="' +
      [cx, y, x + w, cy, cx, y + h, x, cy].join(" ") +
      '"/>'
    );
  if (type === "circle" || type === "doublecircle")
    return (
      '<circle cx="' +
      cx +
      '" cy="' +
      cy +
      '" r="' +
      w / 2 +
      '"/>' +
      (type === "doublecircle"
        ? '<circle cx="' + cx + '" cy="' + cy + '" r="' + (w / 2 - 4) + '"/>'
        : "")
    );
  if (type === "cylinder")
    return (
      '<path d="M' +
      x +
      " " +
      (y + 7) +
      "a" +
      w / 2 +
      " 7 0 1 1 " +
      w +
      " 0v" +
      (h - 14) +
      "a" +
      w / 2 +
      " 7 0 0 1 -" +
      w +
      " 0Z m0 0a" +
      w / 2 +
      " 7 0 0 0 " +
      w +
      ' 0"/>'
    );
  return (
    '<rect x="' +
    x +
    '" y="' +
    y +
    '" width="' +
    w +
    '" height="' +
    h +
    '" rx="' +
    (type === "stadium" ? h / 2 : type === "round" ? 9 : 4) +
    '"/>'
  );
}
// Extend a terminal segment from its ELK bounding box to the actual contour.
function contact(p: ElkPoint, b: Box) {
  const { x, y, width: w, height: h, type } = b;
  const dx = p.x - x - w / 2,
    dy = p.y - y - h / 2;
  const vertical = Math.abs(Math.abs(dy) - h / 2) < 0.01;
  const t = vertical ? Math.abs(dx) : Math.abs(dy);
  const half = (vertical ? w : h) / 2;
  let delta = 0;
  if (type === "diamond") delta = (((vertical ? h : w) / 2) * t) / half;
  if (type === "circle" || type === "doublecircle" || type === "stadium") {
    const r = h / 2;
    delta = r - Math.sqrt(Math.max(0, r * r - Math.max(0, t - half + r) ** 2));
  }
  if (type === "cylinder" && vertical)
    delta = 7 * (1 - Math.sqrt(Math.max(0, 1 - (t / half) ** 2)));
  return {
    x: p.x - (vertical ? 0 : Math.sign(dx) * delta),
    y: p.y - (vertical ? Math.sign(dy) * delta : 0),
  };
}
export async function flow(m: Model, dark: boolean, uid: string) {
  await document.fonts.ready;
  const colors = dark
    ? [
        "#17232c",
        "#263744",
        "#8198a5",
        "#e3edf2",
        "#abc3ce",
        "#ffab68",
        "#153e39",
        "#54341d",
      ]
    : [
        "#fffefa",
        "#f4f6f7",
        "#90a2aa",
        "#243946",
        "#465b67",
        "#ac561f",
        "#dff3ed",
        "#fff1e2",
      ];
  const [paper, fill, border, ink, wire, accent, green, orange] = colors;
  const bg = `var(--pele-bg, ${paper})`;
  const fg = `var(--pele-fg, ${ink})`;
  const line = `var(--pele-line, ${wire})`;
  const feedbackClass = ' class="pele-feedback"';
  const feedbackStroke = `var(--pele-feedback, ${accent})`;
  const text = new Map<string, Label>(),
    sizes = new Map<string, Box>();
  const topology = order(m);
  const { sorted, back } = topology;
  const plan = series(m, back);
  for (const n of m.nodes.values()) {
    const l = await measure(
      n.text ?? n.id,
      16,
      n.type === "diamond" ? 220 : n.type === "circle" ? 155 : 320,
      plan?.across.has(n.id),
    );
    text.set(n.id, l);
    sizes.set(n.id, { x: 0, y: 0, ...bounds(l, n.type), type: n.type });
  }
  for (const g of m.subgraphs) {
    const l = await measure(g.title, 16);
    text.set(g.id, l);
    sizes.set(g.id, { x: 0, y: 0, width: l.width + 24, height: l.height + 12 });
  }
  const title = m.title ? await measure(m.title, 16) : null;
  const labels = await Promise.all(
    m.edges.map((e, i) =>
      measure(
        e.text,
        14,
        210,
        plan?.loop?.index === i ||
          (plan?.across.has(e.start) && !plan.links.includes(i)),
      ),
    ),
  );
  const top = title ? title.height + 20 : 12;
  const { root, groups } = graph(
    m,
    sizes,
    labels.map((l) => ({ width: l.width + 8, height: l.height + 4 })),
    top,
    topology,
  );
  elk ??= new ELK({
    workerUrl,
    algorithms: ["layered"],
  });
  const layered = plan && (await arrange(elk, root, sorted, plan, text, top));
  let layout = layered?.layout ?? (await elk.layout(root));
  let header = layered
    ? { centers: layered.centers, retry: false }
    : headers(layout, root, sorted, text);
  for (let pass = 0; header.retry && pass < 3; pass++) {
    layout = await elk.layout(root);
    header = headers(layout, root, sorted, text);
  }
  const width = Math.max(layout.width!, title ? title.width + 24 : 0),
    height = layout.height!;
  let groupsSVG = "",
    nodesSVG = "",
    edgesSVG = "",
    labelsSVG = "";
  function visit(n: ElkNode, ox: number, oy: number) {
    const key = sorted[Number(n.id.slice(1))],
      g = groups.get(key),
      node = m.nodes.get(key);
    const box = sizes.get(key)!;
    const x = ox + n.x!,
      y = oy + n.y!,
      w = n.width!,
      h = n.height!;
    Object.assign(box, { x, y, width: w, height: h });
    const l = text.get(key)!;
    const source = !g && m.edges.some((e) => back.has(e) && e.start === key);
    const join = !g && m.edges.filter((e) => e.end === key).length >= 3;
    const css = style([
      ...(m.classes.get("default")?.styles ?? []),
      ...(node?.classes ?? g?.classes ?? []).flatMap(
        (c) => m.classes.get(c)?.styles ?? [],
      ),
      ...(node?.styles ?? []),
    ]);
    const base =
      css.fill ??
      `var(--pele-surface, ${g ? bg : source ? orange : join ? green : fill})`;
    const stroke =
      css.stroke ??
      (source
        ? feedbackStroke
        : `var(--pele-border, ${join ? "#318573" : border})`);
    const color =
      css.color ??
      (css.fill && !css.fill.startsWith("none")
        ? "var(--pele-fg, #243946)"
        : fg);
    const svg =
      "<g data-" +
      (g ? "group" : "node") +
      '="' +
      esc(key) +
      '"' +
      (source ? feedbackClass : "") +
      '><g stroke="' +
      stroke +
      '" stroke-width="' +
      (css["stroke-width"] ?? (g ? 1 : "var(--pele-node-width, 1)")) +
      '" stroke-dasharray="' +
      (css["stroke-dasharray"] ?? (g ? "5 3" : "none")) +
      '" fill="' +
      base +
      '">' +
      shape(box) +
      "</g>" +
      l.draw(
        header.centers.get(n.id) ?? x + w / 2,
        y + (g ? l.height / 2 + 6 : h / 2),
        color,
      ) +
      "</g>";
    if (g) groupsSVG += svg;
    else nodesSVG += svg;
    for (const c of n.children ?? []) visit(c, x, y);
  }
  for (const n of layout.children!) visit(n, 0, 0);
  for (const edge of layout.edges!) {
    // ELK reports each section and label relative to its lowest common ancestor.
    const owner = (edge as typeof edge & { container: string }).container;
    if (owner !== "root") {
      const { x, y } = sizes.get(sorted[Number(owner.slice(1))])!;
      translate(edge, x, y);
    }
    const i = Number(edge.id.slice(1)),
      e = m.edges[i],
      feedback = back.has(e);
    if (!edge.sections?.length) throw Error("No route for edge " + i);
    if (e.stroke === "invisible") continue;
    const css = style([
      ...(m.defaultEdgeStyle ?? []),
      ...e.classes.flatMap((c) => m.classes.get(c)?.styles ?? []),
      ...(e.style ?? []),
    ]);
    const stroke = css.stroke ?? (feedback ? feedbackStroke : line);
    const edgeClass = feedback ? feedbackClass : "";
    const dash = e.stroke === "dotted" ? "4 4" : "none";
    const arrow = e.type ?? "arrow_point";
    const marker = uid + "a" + i;
    if (arrow !== "arrow_open")
      edgesSVG +=
        "<defs><marker" +
        edgeClass +
        ' id="' +
        marker +
        '" markerWidth="9" markerHeight="9" refX="8" refY="4.5" markerUnits="userSpaceOnUse" orient="auto-start-reverse" fill="' +
        stroke +
        '">' +
        (arrow.endsWith("circle")
          ? '<circle cx="4" cy="4.5" r="4"/>'
          : arrow.endsWith("cross")
            ? '<path d="M1 1L8 8M8 1L1 8" stroke="' +
              stroke +
              '" stroke-width="1.8"/>'
            : '<path d="M0 0.5L8 4.5L0 8.5Z"/>') +
        "</marker></defs>";
    for (const s of edge.sections) {
      if (groups.size && feedback) {
        [s.startPoint, s.endPoint] = [s.endPoint, s.startPoint];
        s.bendPoints?.reverse();
      }
      const pts = [
        contact(s.startPoint, sizes.get(e.start)!),
        ...(s.bendPoints ?? []),
        contact(s.endPoint, sizes.get(e.end)!),
      ];
      edgesSVG +=
        "<polyline" +
        edgeClass +
        ' data-edge="' +
        i +
        '" data-from="' +
        esc(e.start) +
        '" data-to="' +
        esc(e.end) +
        '" data-feedback="' +
        feedback +
        '" points="' +
        pts.map((p) => p.x + "," + p.y).join(" ") +
        '" fill="none" stroke="' +
        stroke +
        '" stroke-width="' +
        (css["stroke-width"] ?? (e.stroke === "thick" ? 3 : 1.35)) +
        '" stroke-dasharray="' +
        (css["stroke-dasharray"] ??
          (feedback ? `var(--pele-feedback-dash, ${dash})` : dash)) +
        '"' +
        (arrow.startsWith("double")
          ? ' marker-start="url(#' + marker + ')"'
          : "") +
        (arrow === "arrow_open" ? "" : ' marker-end="url(#' + marker + ')"') +
        "/>";
    }
    const l = edge.labels?.[0];
    if (l)
      labelsSVG +=
        "<g" +
        edgeClass +
        ' data-label="' +
        i +
        '"><rect x="' +
        l.x +
        '" y="' +
        l.y +
        '" width="' +
        l.width +
        '" height="' +
        l.height +
        '" fill="' +
        bg +
        '"/>' +
        labels[i].draw(
          l.x! + l.width! / 2,
          l.y! + l.height! / 2,
          css.color ?? (feedback ? `var(--pele-feedback, ${fg})` : fg),
        ) +
        "</g>";
  }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" class="pele-flowchart" role="img" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    width +
    " " +
    height +
    '" font-family="' +
    font +
    '"><rect width="100%" height="100%" fill="' +
    bg +
    '"/>' +
    (title?.draw(width / 2, title.height / 2 + 8, fg) ?? "") +
    groupsSVG +
    edgesSVG +
    nodesSVG +
    labelsSVG +
    "</svg>";
  return { svg, width, height, type: m.type };
}
