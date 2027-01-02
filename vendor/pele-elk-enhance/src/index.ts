import { detectType, load, parse, renderAsync } from "pele/lazy";
import { flow } from "./flow.js";
import DOMPurify from "dompurify";
let serial = 0;
export type Options = {
  theme?: "dark" | "light";
  zoom?: number;
  onError?: (error: Error | null) => void;
};
export async function render(source: string, options: Options = {}) {
  const type = detectType(source),
    idPrefix = "pe" + ++serial + "_";
  if (type === "flowchart") {
    await load(type);
    const model = parse(source);
    if (model.type === "flowchart")
      return flow(model, options.theme === "dark", idPrefix);
  }
  const result = await renderAsync(source, {
    links: false,
    images: false,
    idPrefix,
    responsive: false,
    fontFamily: "system-ui, sans-serif",
  });
  const svg = DOMPurify.sanitize(result.svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: [
      "a",
      "image",
      "foreignObject",
      "style",
      "use",
      "animate",
      "set",
    ],
  });
  return { ...result, svg };
}
export function mount(
  host: HTMLElement,
  source: string,
  options: Options = {},
) {
  let version = 0,
    disposed = false,
    zoom = options.zoom ?? 1;
  const viewport = document.createElement("div");
  viewport.style.cssText = "overflow:auto;max-width:100%";
  host.replaceChildren(viewport);
  let initial = true;
  function resize() {
    const svg = viewport.querySelector("svg");
    if (!svg) return;
    const { width, height } = svg.viewBox.baseVal;
    svg.style.width = width * zoom + "px";
    svg.style.height = height * zoom + "px";
    // Place the first visible row in reach even for a very wide fan-out.
    // Later edits and resizes must respect the reader's scroll position.
    if (initial && viewport.clientWidth) {
      initial = false;
      if (viewport.scrollWidth > viewport.clientWidth) {
        const boxes = Array.from(
          svg.querySelectorAll<SVGGElement>("[data-node]"),
          (n) => n.getBBox(),
        );
        const first = boxes.sort((a, b) => a.y - b.y || a.x - b.x)[0];
        if (first && (first.x + first.width) * zoom > viewport.clientWidth)
          viewport.scrollLeft = Math.max(
            0,
            (first.x + first.width / 2) * zoom - viewport.clientWidth / 2,
          );
      }
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  async function update(next: string, settings: Options = {}) {
    if (disposed) return false;
    const token = ++version;
    options = { ...options, ...settings };
    zoom = settings.zoom ?? zoom;
    try {
      const result = await render(next, options);
      if (token !== version) return false;
      const scroll = viewport.scrollLeft;
      const restore = !initial;
      viewport.innerHTML = result.svg;
      // Pele defines the diagram's fill, stroke and font variables on the SVG.
      const { style } = viewport.querySelector("svg")!;
      Object.assign(style, {
        display: "block",
        margin: "auto",
        maxWidth: "none",
      });
      if (options.theme === "dark") {
        style.setProperty("--pele-bg", "#17232c");
        style.setProperty("--pele-fg", "white");
        style.setProperty("--pele-line", "#abc3ce");
        style.setProperty("--pele-surface", "#263744");
        style.setProperty("--pele-surface-alt", "#153e39");
      }
      resize();
      if (restore) viewport.scrollLeft = scroll;
      host.removeAttribute("data-error");
      options.onError?.(null);
      return true;
    } catch (e) {
      if (token !== version) return false;
      const error = e instanceof Error ? e : new Error(String(e));
      host.dataset.error = error.message;
      if (!viewport.firstChild) viewport.textContent = next;
      options.onError?.(error);
      return false;
    }
  }
  return {
    ready: update(source),
    update,
    setZoom(value: number) {
      zoom = value;
      resize();
    },
    destroy() {
      disposed = true;
      version++;
      observer.disconnect();
      viewport.remove();
      host.removeAttribute("data-error");
    },
  };
}
