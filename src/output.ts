import { invoke, isTauri } from "@tauri-apps/api/core";
import { render } from "../vendor/pele-elk-enhance/src";
import DOMPurify from "dompurify";
import { marked } from "marked";
import katex from "katex";
import { forMarked, frontMatter, markdown } from "./markdown";
import flowchartCSS from "./flowchart.css?inline";
import { imageBlob } from "./images";

async function save(name: string, kind: string, blob: Blob) {
  const data = Array.from(new Uint8Array(await blob.arrayBuffer()));
  return invoke<boolean>("export_file", { name, kind, data });
}
async function diagram(source: string) {
  const { svg, width, height } = await render(source);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const el = doc.documentElement;
  if (el.localName !== "svg") throw Error("无法解析图表");
  if (el.classList.contains("pele-flowchart")) {
    // Standalone SVGs and <img> documents cannot inherit the editor stylesheet.
    const palette = getComputedStyle(document.documentElement);
    for (const key of ["--paper", "--wash", "--ink", "--muted", "--accent"])
      el.style.setProperty(key, palette.getPropertyValue(key));
    const style = doc.createElementNS(el.namespaceURI, "style");
    style.textContent = flowchartCSS;
    el.prepend(style);
  }
  el.setAttribute("width", String(width));
  el.setAttribute("height", String(height));
  return new Blob([new XMLSerializer().serializeToString(el)], {
    type: "image/svg+xml",
  });
}
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function saveDiagram(source: string, kind: "png" | "svg") {
  const svg = await diagram(source);
  if (kind === "svg") return save("diagram", kind, svg);
  const img = new Image();
  img.src = await dataUrl(svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth * 2;
  canvas.height = img.naturalHeight * 2;
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("PNG 编码失败")))),
  );
  return save("diagram", kind, png);
}

// Render the complete document, including sections outside CodeMirror's viewport.
async function article(text: string) {
  const source = text.slice(frontMatter(text).length);
  const notes: string[] = [];
  const math: { tex: string; display: boolean }[] = [];
  let start = 0,
    md = "";
  markdown.parse(source).iterate({
    enter({ name, from, to }) {
      if (name === "LinkReference" || name === "Link") {
        const label = /^\[\^([^\]]+)\]/.exec(source.slice(from, to));
        if (label) {
          const number = notes.push(label[1]) - 1;
          md +=
            source.slice(start, from) +
            '<sup data-note="' +
            number +
            '"></sup>';
          start = from + label[0].length;
          return false;
        }
      }
      if (name !== "InlineMath" && name !== "DisplayMath") return;
      const display = name === "DisplayMath",
        n = display ? 2 : 1;
      md +=
        source.slice(start, from) +
        '<span data-formula="' +
        math.length +
        '"></span>';
      math.push({ tex: source.slice(from + n, to - n), display });
      start = to;
    },
  });
  const host = document.createElement("article");
  host.className = "output";
  host.innerHTML = DOMPurify.sanitize(
    marked.parse(forMarked(md + source.slice(start)), { async: false }),
    {
      ALLOWED_TAGS: [
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "p",
        "ul",
        "ol",
        "li",
        "input",
        "em",
        "strong",
        "del",
        "blockquote",
        "pre",
        "code",
        "br",
        "hr",
        "a",
        "img",
        "table",
        "thead",
        "tbody",
        "tr",
        "th",
        "td",
        "span",
        "sup",
        "sub",
        "kbd",
        "details",
        "summary",
        "div",
      ],
      ALLOWED_ATTR: [
        "href",
        "src",
        "alt",
        "title",
        "width",
        "class",
        "type",
        "checked",
        "disabled",
        "start",
        "align",
        "data-formula",
        "data-note",
      ],
      ALLOW_DATA_ATTR: false,
    },
  );
  for (const el of host.querySelectorAll("input")) {
    if (el.type !== "checkbox") el.remove();
    else el.disabled = true;
  }
  for (const el of host.querySelectorAll<HTMLElement>("span[data-formula]")) {
    const formula = math[Number(el.dataset.formula)];
    if (formula)
      katex.render(formula.tex, el, {
        displayMode: formula.display,
        output: "mathml",
        throwOnError: false,
        trust: false,
      });
  }
  for (const el of host.querySelectorAll<HTMLElement>("sup[data-note]")) {
    const note = notes[Number(el.dataset.note)];
    if (note) el.textContent = "[" + note + "]";
  }
  const headings = host.querySelectorAll("h1,h2,h3,h4,h5,h6");
  for (const h of headings)
    h.id = h
      .textContent!.trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s+/g, "-");
  for (const p of host.querySelectorAll("p")) {
    if (p.textContent?.trim().toLowerCase() !== "[toc]") continue;
    const index = document.createElement("ol");
    for (const h of headings) {
      const a = index
        .appendChild(document.createElement("li"))
        .appendChild(document.createElement("a"));
      a.href = "#" + h.id;
      a.textContent = h.textContent;
    }
    p.replaceWith(index);
  }
  for (const img of host.querySelectorAll("img")) {
    const url = img.getAttribute("src");
    if (!url || url.startsWith("data:")) continue;
    try {
      const data = await imageBlob(url);
      img.src = await dataUrl(data);
    } catch (e) {
      throw Error("加载图片失败 · " + url + " · " + String(e));
    }
  }
  for (const code of host.querySelectorAll("pre > code.language-mermaid")) {
    const img = new Image();
    img.alt = "Mermaid";
    img.src = await dataUrl(await diagram(code.textContent!));
    code.parentElement!.replaceWith(img);
  }
  await Promise.all(
    Array.from(host.querySelectorAll("img"), (img) => img.decode()),
  );
  return host;
}
export async function output(action: string, text: string, path: string) {
  const name =
    path
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.[^.]+$/, "") || "未命名";
  const articleNode = await article(text);
  if (action === "html") {
    const doc = document.implementation.createHTMLDocument(name);
    doc.documentElement.lang = "zh-CN";
    const meta = doc.createElement("meta");
    meta.setAttribute("charset", "UTF-8");
    doc.head.prepend(meta);
    const style = doc.head.appendChild(doc.createElement("style"));
    style.textContent =
      "body{max-width:780px;margin:3em auto;padding:0 5%}" + printStyle;
    doc.body.append(articleNode);
    return save(
      name,
      "html",
      new Blob(["<!doctype html>\n", doc.documentElement.outerHTML]),
    );
  }
  const style = document.createElement("style");
  style.textContent = printStyle;
  document.head.append(style);
  document.body.append(articleNode);
  const cleanup = () => {
    style.remove();
    articleNode.remove();
  };
  try {
    await document.fonts.ready;
    if (action === "pdf" && isTauri() && /Linux/.test(navigator.userAgent))
      return await invoke<boolean>("export_pdf", { name });
    window.print();
    return false;
  } finally {
    cleanup();
  }
}

const printStyle = `
.output{font:12pt/1.7 system-ui,sans-serif;color:#222;background:white;overflow-wrap:anywhere}
.output :is(h1,h2,h3,h4,h5,h6){break-after:avoid;line-height:1.35}
.output img{max-width:100%;max-height:88vh;object-fit:contain;break-inside:avoid}
.output code{color:#333;font-family:monospace;background:#f4f4f4}
.output pre{white-space:pre-wrap;background:#f4f4f4;padding:.8em}
.output blockquote{margin-left:0;padding-left:1em;border-left:3px solid #aaa}
.output table{border-collapse:collapse;max-width:100%}
.output tr{break-inside:avoid}
.output td,.output th{border:1px solid #aaa;padding:.3em .6em}
.output a{color:#184579}
@media print {
 @page{margin:16mm}
 html:root,body{display:block;height:auto;overflow:visible;background:white;color-scheme:light;margin:0;padding:0}
 body > :not(.output){display:none!important}
 body > .output {display:block}
}`;
