import { invoke } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import Turndown from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { EditorView } from "@codemirror/view";
import type { Destination } from "./links";
import { context, dialog, promptText } from "./controls";

const convert = new Turndown({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
}).use(gfm);
export function pasteRich(event: ClipboardEvent, view: EditorView) {
  const html = event.clipboardData?.getData("text/html");
  if (
    !html ||
    !/<(p|h[1-6]|table|ul|ol|a|b|i|strong|em|pre|blockquote|img|code)\b/i.test(
      html,
    )
  )
    return false;
  const clean = DOMPurify.sanitize(html, {
    FORBID_TAGS: ["style", "script", "iframe", "svg"],
    FORBID_ATTR: ["style"],
  });
  const text = convert.turndown(clean);
  if (!text) return false;
  view.dispatch(view.state.replaceSelection(text), {
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  return true;
}
export async function imageBlob(url: string) {
  const remote = /^https?:\/\//i.test(url);
  const bytes = await invoke<ArrayBuffer>(
    remote ? "image_bytes" : "local_image",
    remote ? { address: url } : { name: decodeURIComponent(url) },
  );
  return new Blob([bytes]);
}
async function png(url: string) {
  const bmp = await createImageBitmap(await imageBlob(url));
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise<Blob>((ok, fail) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : fail(Error("图片编码失败")))),
  );
}
export function imageMenu(
  event: MouseEvent,
  view: EditorView,
  links: IterableIterator<Destination>,
  fail: (message: string) => void,
) {
  const el = (event.target as HTMLElement).closest<HTMLElement>(
    ".preview.image",
  );
  if (!el) return;
  const at = Number(el.dataset.start);
  const item = Array.from(links).find((d) => d.image && d.from === at);
  if (!item) return;
  const doc = view.state.doc;
  const { from, to, url } = item;
  const address = doc.sliceString(url.from, url.to);
  const alt = el.querySelector("img")?.alt ?? "图片";
  const report = (e: unknown) => fail(String(e));
  function change(insert: string, a = from, b = to) {
    if (view.state.doc !== doc || !view.dom.isConnected)
      return fail("文档已更改，请重新选择图片");
    view.dispatch({
      changes: { from: a, to: b, insert },
      userEvent: "input.image",
    });
  }
  context(event, {
    复制图片: () =>
      navigator.clipboard
        .write([new ClipboardItem({ "image/png": png(address) })])
        .catch(report),
    复制地址: () => navigator.clipboard.writeText(address).catch(report),
    替换地址: async () => {
      const dest = await promptText("图片地址", address);
      if (dest) change(dest, url.from, url.to);
    },
    调整宽度: async () => {
      const width = await promptText(
        "显示宽度（像素）",
        String(el.querySelector("img")?.width || 320),
      );
      if (!width) return;
      if (!/^[1-9]\d{0,4}$/.test(width)) return fail("请输入有效像素宽度");
      const escape = (s: string) =>
        s.replaceAll('"', "&quot;").replaceAll("<", "&lt;");
      change(
        '<img src="' +
          escape(address) +
          '" alt="' +
          escape(alt) +
          '" width="' +
          width +
          '">',
      );
    },
    删除图片: () => change(""),
  });
}
export async function checkLinks(
  view: EditorView,
  links: IterableIterator<Destination>,
  anchor: (text: string) => boolean,
) {
  const box = dialog("检查图片与链接");
  const status = box.appendChild(document.createElement("p"));
  const seen = new Map<string, boolean>();
  for (const { image, url } of links)
    seen.set(view.state.sliceDoc(url.from, url.to), image);
  let done = 0,
    bad = 0;
  box.showModal();
  status.textContent = "共 " + seen.size + " 个地址";
  for (const [url, image] of seen) {
    if (!box.open) return;
    try {
      if (url.startsWith("#")) {
        if (!anchor(decodeURIComponent(url.slice(1))))
          throw Error("未找到标题");
      } else if (!/^(mailto:|tel:)/i.test(url))
        await invoke("check_link", {
          address: /^https?:/i.test(url)
            ? url
            : decodeURIComponent(url.split("#")[0]),
          image,
        });
    } catch (e) {
      bad++;
      const row = box.appendChild(document.createElement("p"));
      row.textContent = url + " · " + String(e);
    }
    status.textContent = "已检查 " + ++done + "/" + seen.size + "，异常 " + bad;
  }
}
