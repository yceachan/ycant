import type { Tooltip } from "@codemirror/view";
import katex from "katex";

export function renderMath(
  host: HTMLElement,
  source: string,
  display: boolean,
) {
  try {
    katex.render(source, host, { displayMode: display, trust: false });
  } catch (error) {
    if (!(error instanceof katex.ParseError)) throw error;
    const message =
      /Unexpected end of input/.test(error.rawMessage) &&
      /\\frac\s*(?:\{[^{}]*\})?\s*$/.test(source)
        ? "Missing argument for \\frac"
        : error.rawMessage;
    host.classList.add("math-error");
    host.textContent = "Error: " + message;
  }
}

export function mathTooltip(
  from: number,
  to: number,
  pos: number,
  source: string,
  display: boolean,
): Tooltip {
  return {
    pos,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "math-tip";
      const output = dom.appendChild(document.createElement("div"));
      renderMath(output, source, display);
      const offset = { x: 0, y: 12 };
      let center = 0;
      return {
        dom,
        offset,
        getCoords() {
          const start = view.coordsAtPos(from, 1),
            end = view.coordsAtPos(to, -1);
          const caret = view.coordsAtPos(pos);
          // CodeMirror hides a tooltip when its anchor has scrolled out of view.
          if (!caret) return caret!;
          center =
            start && end && start.top === end.top
              ? (start.left + end.right) / 2
              : caret.left;
          offset.x = -dom.offsetWidth / 2;
          return {
            top: caret.top,
            bottom: caret.bottom,
            left: center,
            right: center,
          };
        },
        positioned() {
          dom.style.setProperty(
            "--pointer",
            center - dom.getBoundingClientRect().left + "px",
          );
        },
      };
    },
  };
}
