import type { Size } from "./graph.js";
export const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const words = new Intl.Segmenter("zh", { granularity: "word" });
export const font = "system-ui, sans-serif";
export type Label = Size & {
  draw: (x: number, y: number, color: string) => string;
};
export async function measure(
  source: string,
  size: number,
  max = 320,
  balance = false,
): Promise<Label> {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = size + "px " + font;
  const lines = source
    .replace(/<\/?(?:b|strong)>/gi, "\u0001")
    .replace(/<br\s*\/?>|\\n/gi, "\n")
    .replace(
      /&(lt|gt|quot|amp|apos);/g,
      (_, k: string) =>
        ({ lt: "<", gt: ">", quot: '"', amp: "&", apos: "'" })[k]!,
    )
    .split("\n");
  const chunks: {
    width: number;
    height: number;
    html?: string;
    text?: string;
  }[] = [];
  const h = Math.ceil(size * 1.25);
  for (const line of lines) {
    if (/\$\$.+?\$\$/.test(line)) {
      const katex = await import("katex");
      const box = document.createElement("div");
      box.style.cssText =
        "position:absolute;visibility:hidden;white-space:pre;font:" +
        size +
        "px " +
        font;
      box.innerHTML = line
        .split("$$")
        .map((v, i) =>
          i % 2
            ? katex.default.renderToString(v, {
                trust: false,
                throwOnError: false,
                output: "html",
              })
            : esc(v),
        )
        .join("");
      document.body.append(box);
      const { width, height } = box.getBoundingClientRect();
      chunks.push({
        html: box.innerHTML,
        width: Math.ceil(width) + 2,
        height: Math.ceil(height) + 2,
      });
      box.remove();
      continue;
    }
    let run = "";
    const widthOf = (s: string) =>
      s.split("\u0001").reduce((w, t, i) => {
        ctx.font = (i % 2 ? "bold " : "") + size + "px " + font;
        return w + ctx.measureText(t).width;
      }, 0);
    const add = () =>
      chunks.push({ text: run, width: Math.ceil(widthOf(run)), height: h });
    // Only balance labels that would otherwise occupy a single long line.
    // Keep technical names whole and prefer a break before a parenthesis.
    const width =
      balance && lines.length === 1 && !line.includes("\u0001")
        ? widthOf(line)
        : 0;
    if (width > size * 8 && width <= max) {
      let best = width * 0.8,
        split = 0;
      for (const { index, segment } of words.segment(line)) {
        if (
          !index ||
          /^[\s，。！？、；：,.!?;:）)\]】》」』”’+>]/u.test(segment) ||
          /[（(]$/u.test(line.slice(0, index))
        )
          continue;
        const cost =
          Math.max(widthOf(line.slice(0, index)), widthOf(line.slice(index))) -
          (/^[（(]/.test(segment)
            ? size * 2
            : /\s/.test(line[index - 1])
              ? size
              : 0);
        if (cost < best) {
          best = cost;
          split = index;
        }
      }
      if (split) {
        run = line.slice(0, split);
        add();
        run = line.slice(split);
        add();
        continue;
      }
    }
    for (const part of line.match(/[a-zA-Z0-9_./-]+|./gu) ?? []) {
      // Include closing punctuation in the measured line, even at the soft wrap limit.
      if (
        run &&
        !/^[，。！？、；：,.!?;:）)\]】》」』”’]$/u.test(part) &&
        widthOf(run + part) > max
      ) {
        add();
        run = "";
      }
      run += part;
    }
    add();
  }
  const width = Math.max(...chunks.map((c) => c.width)),
    height = chunks.reduce((v, c) => v + c.height, 0);
  return {
    width,
    height,
    draw(x, y, color) {
      let top = y - height / 2;
      return chunks
        .map((c) => {
          const svg = c.html
            ? '<foreignObject x="' +
              (x - c.width / 2) +
              '" y="' +
              top +
              '" width="' +
              c.width +
              '" height="' +
              c.height +
              '"><div xmlns="http://www.w3.org/1999/xhtml" style="color:' +
              color +
              ";text-align:center;white-space:pre;font-size:" +
              size +
              'px">' +
              c.html +
              "</div></foreignObject>"
            : '<text xml:space="preserve" x="' +
              x +
              '" y="' +
              (top + c.height / 2 + size * 0.345) +
              '" font-size="' +
              size +
              '" text-anchor="middle" fill="' +
              color +
              '">' +
              c
                .text!.split("\u0001")
                .map((v, i) =>
                  i % 2
                    ? '<tspan font-weight="bold">' + esc(v) + "</tspan>"
                    : esc(v),
                )
                .join("") +
              "</text>";
          top += c.height;
          return svg;
        })
        .join("");
    },
  };
}
export function bounds(l: Size, type?: string) {
  let width = Math.max(36, l.width + 16),
    height = l.height + 16;
  if (type === "diamond") {
    width += l.width * 0.45 + 22;
    height += l.height * 1.7 + 8;
  }
  if (type === "stadium") width += 12;
  if (type === "circle" || type === "doublecircle")
    width = height = Math.ceil(Math.hypot(l.width, l.height)) + 18;
  if (type === "cylinder") height += 14;
  return { width, height };
}
