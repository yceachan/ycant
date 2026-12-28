import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

export type Destination = {
  from: number;
  to: number;
  image: boolean;
  url: { from: number; to: number };
};

export function destinations(tree: Tree, doc: Text) {
  const links = new Map<number, Destination>();
  const definitions = new Map<string, Destination["url"]>();
  const references: (Omit<Destination, "url"> & { key: string })[] = [];
  const label = (text: string) =>
    text.trim().replace(/\s+/g, " ").toLowerCase();
  function address(node: SyntaxNode) {
    const { from, to } = node;
    return doc.sliceString(from, from + 1) === "<"
      ? { from: from + 1, to: to - 1 }
      : { from, to };
  }
  tree.iterate({
    enter({ node, name, from, to }) {
      if (name === "LinkReference") {
        const id = node.getChild("LinkLabel"),
          url = node.getChild("URL");
        if (id && url) {
          const key = label(doc.sliceString(id.from + 1, id.to - 1));
          if (!key.startsWith("^") && !definitions.has(key))
            definitions.set(key, address(url));
        }
      }
      if (name === "HTMLTag" || name === "HTMLBlock") {
        // Extract src offsets only. Never insert user HTML into the WebView.
        const text = doc.sliceString(from, to);
        const tags = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
        if (text.replace(tags, "").trim()) return;
        for (const tag of text.matchAll(tags)) {
          const attributes =
            /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/dg;
          const src = Array.from(tag[0].matchAll(attributes)).find(
            (attr) => attr[1].toLowerCase() === "src",
          );
          if (!src?.indices) continue;
          const start = from + tag.index;
          const [a, b] = src.indices[2] ?? src.indices[3] ?? src.indices[4];
          links.set(start, {
            from: start,
            to: start + tag[0].length,
            image: true,
            url: { from: start + a, to: start + b },
          });
        }
      }
      if (name !== "Image" && name !== "Link" && name !== "Autolink") return;
      const image = name === "Image",
        url = node.getChild("URL");
      if (url) {
        links.set(from, { from, to, image, url: address(url) });
      } else if (image && doc.sliceString(to - 2, to) === "()") {
        links.set(from, { from, to, image, url: { from: to - 1, to: to - 1 } });
      } else {
        const id = node.getChild("LinkLabel");
        const close = node.getChildren("LinkMark")[1];
        if (!close) return;
        const key =
          id && id.to > id.from + 2
            ? doc.sliceString(id.from + 1, id.to - 1)
            : doc.sliceString(node.firstChild!.to, close.from);
        references.push({ from, to, image, key: label(key) });
      }
      if (image) return false;
    },
  });
  for (const { key, ...link } of references) {
    const url = definitions.get(key);
    if (url) links.set(link.from, { ...link, url });
  }
  return links;
}

export function localImage(url: string) {
  return !!url && !/^(?:[a-z][\w+.-]*:|\/|\\|#)/i.test(url);
}
