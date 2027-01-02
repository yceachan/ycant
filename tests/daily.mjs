import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  await page.addInitScript(() => {
    window.disk = "";
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (cmd, a) => {
        switch (cmd) {
          case "image_bytes":
            return fetch("/src-tauri/icons/32x32.png").then((res) =>
              res.arrayBuffer(),
            );
          case "export_file":
            (window.exports ??= {})[a.kind] = a.data;
            return true;
          case "pick_image":
            window.picks = (window.picks ?? 0) + 1;
            return ["png", [1, 2, 3]];
          case "upload_image":
            if (window.delay)
              return new Promise((resolve) => {
                window.pending = a.id;
                window.finish = resolve;
              });
            if (!window.retry) throw Error("图床不可用");
            return "https://example.org/test.png";
          case "cancel_upload":
            window.cancelled = a.id;
            window.finish("https://example.org/cancelled.png");
            return;
          case "check_link":
            if (a.address === "lost.md") throw Error("不存在");
            return;
          case "open_note":
            if (window.emptyWorkspace) return null;
            return { path: "/notes/a.md", text: window.disk };
          case "watch_note":
            window.changed = a.onChange.onmessage;
            return;
          case "read_current":
            return window.disk;
          case "save_note":
            window.disk = a.text;
            return "/notes/a.md";
          case "plugin:dialog|message":
            return window.choice ?? "放弃修改";
          case "link_path":
            return "/notes/" + a.name;
          case "open_entry":
            window.disk = "# B\n\n目标段落";
            return { path: a.path, text: window.disk };
          case "open_web":
            window.web = a.address;
            return;
          case "new_note":
            return;
          case "recent":
            if (window.emptyWorkspace)
              return {
                files: ["\\\\?\\C:\\笔记\\面经.md"],
                folders: ["/notes"],
              };
            return { files: ["/notes/a.md"], folders: ["/notes"] };
          case "activate_note":
          case "watch_tree":
            return;
          case "search_notes":
            if (window.emptyWorkspace) return [];
            return [
              {
                path: "/notes/b.md",
                label: "b.md",
                line: a.full ? 3 : 0,
                snippet: "目标段落",
              },
            ];
          case "folder":
            if (a.pick) window.emptyWorkspace = false;
            if (window.emptyWorkspace) return null;
            return { path: "/notes", entries: [] };
          default:
            throw Error(cmd);
        }
      },
    };
  });
  const url = server.resolvedUrls.local[0];
  const key = (k) => page.keyboard.press(k);
  const type = (t) => page.keyboard.insertText(t);
  const click = (s) => page.locator(s).first().click();
  const wait = (s) => page.waitForSelector(s);
  async function note(t) {
    await page.evaluate((value) => (window.disk = value), t);
    await key("Control+o");
    await wait(".cm-content");
  }
  async function saved() {
    await key("Control+s");
    return page.evaluate(() => window.disk);
  }
  await page.goto(url);
  await wait("#name:has-text('a.md')");
  await type("abc");
  await key("Control+a");
  await key("Control+b");
  assert.equal(await saved(), "**abc**");
  await key("Control+b");
  await key("Control+k");
  await type("b.md#B");
  assert.equal(await saved(), "[abc](b.md#B)");
  await key("Control+End");
  await page.locator(".link").click({ modifiers: ["Control"] });
  await wait("#name:has-text('b.md')");
  const address = "**`VA -> PA`（物理地址）**";
  const prefix = "在指令执行过程中，CPU 始终";
  const paragraph =
    prefix +
    "以当前进程的**虚拟地址（VA）**执行取指（Fetch）与访存（Load、Store）；核内 **MMU** 负责依据 Kernel 在内存中定义的页表规则**，完成 " +
    address +
    "的翻译与权限裁决，并利用 **TLB（Translation Lookaside Buffer）**缓存近期翻译结果。";
  await note(paragraph);
  await key("Control+Home");
  assert.deepEqual(await page.locator(".StrongEmphasis").allTextContents(), [
    "虚拟地址（VA）",
    "MMU",
    "VA -> PA（物理地址）",
    "TLB（Translation Lookaside Buffer）",
  ]);
  for (let i = 0; i < prefix.length; i++) await key("ArrowRight");
  await key("Control+b");
  assert.equal(await saved(), paragraph.replace("始终", "**始终**"));
  await key("Control+b");
  assert.equal(await saved(), paragraph);
  await type("!");
  assert.equal(await saved(), paragraph.replace("始终", "始终!"));
  await note("　Kernel　");
  await key("Control+Home");
  await key("Control+b");
  assert.equal(await saved(), "　Kernel　");
  await key("ArrowRight");
  await key("ArrowRight");
  await key("Control+b");
  assert.equal(await saved(), "　**Kernel**　");
  await note(address);
  await key("Control+End");
  for (let i = 0; i < 5; i++) await key("ArrowLeft");
  await key("Control+b");
  assert.equal(await saved(), "`VA -> PA`（物理地址）");
  const fetchText =
    "执行取指（Fetch）与访存（Load、Store）；核内 **MMU** 负责依据 Kernel 在内存中定义的页表规则，完成 ";
  const mixed = "）**" + fetchText + "**\r\n\r\n完成" + address + "转换";
  await note(mixed);
  await key("Control+Home");
  assert.equal(
    await page.locator(".StrongEmphasis").first().textContent(),
    fetchText.replace("**MMU**", "MMU"),
  );
  assert.ok(
    await page
      .locator(".StrongEmphasis .InlineCode")
      .evaluate((el) => Number(getComputedStyle(el).fontWeight) >= 600),
  );
  assert.equal(await saved(), mixed);
  await note("开头\n\n");
  await key("Control+End");
  await type("**全角 *空格*　");
  await page.keyboard.type("**");
  await key("Control+Home");
  assert.equal(
    await page.locator(".StrongEmphasis").textContent(),
    "全角 空格　",
  );
  assert.equal(await saved(), "开头\n\n**全角 *空格*　**");
  await note(
    "top\n\n[网页](https://example.org) [锚点](#hello-world)\n\n# Hello World",
  );
  await page
    .locator(".link")
    .first()
    .click({ modifiers: ["Control"] });
  assert.equal(await page.evaluate(() => window.web), "https://example.org");
  await page
    .locator(".link")
    .last()
    .click({ modifiers: ["Control"] });
  await wait("#count:has-text('第 5 行')");
  await note("first");
  await key("Control+3");
  assert.equal(await saved(), "### first");
  await note("1. one\n2. two");
  await key("End");
  await key("Enter");
  await type("new");
  assert.equal(await saved(), "1. one\n2. new\n3. two");
  await key("Home");
  await key("Shift+ArrowDown");
  await key("Backspace");
  assert.equal(await saved(), "1. one\n2. two");
  await key("Control+Home");
  await key("Shift+ArrowDown");
  await key("Backspace");
  assert.equal(await saved(), "1. two");
  await note("");
  await page.keyboard.type("- parent");
  await key("Shift+Enter");
  assert.equal(await saved(), "- parent\n  ");
  await page.keyboard.type("- see it looks :");
  await key("Shift+Enter");
  await page.keyboard.type("- child");
  await key("Enter");
  await key("F8");
  await key("Escape");
  assert.equal(await page.locator("header").isVisible(), false);
  assert.equal(
    await saved(),
    "- parent\n  - see it looks :\n    - child\n    ",
  );
  await key("F8");
  await page.keyboard.type("- sibling");
  await key("Enter");
  await key("Enter");
  await type("second");
  await key("Enter");
  await key("Enter");
  await key("Enter");
  await type("body");
  const list =
    "- parent\n  - see it looks :\n    - child\n    - sibling\n  - second\nbody";
  assert.equal(await saved(), list);
  const point = await page
    .locator(".depth-1")
    .first()
    .evaluate((line) => {
      const text = line.lastChild;
      const range = document.createRange();
      range.setStart(text, text.textContent.indexOf("looks"));
      range.collapse(true);
      const { x, y, height } = range.getBoundingClientRect();
      return { x, y: y + height / 2 };
    });
  await page.mouse.click(point.x, point.y);
  await type("really ");
  assert.equal(await saved(), list.replace("looks", "really looks"));
  await note("- [ ] todo");
  await click(".task input");
  await key("Control+End");
  await key("Enter");
  await type("next");
  assert.equal(await saved(), "- [x] todo\n- [ ] next");
  await note("");
  await page.keyboard.type("```");
  await wait(".cm-tooltip-autocomplete");
  await click(".cm-completionLabel:has-text('rust')");
  await type("fn main()");
  assert.equal(await saved(), "```rust\nfn main()\n```");
  await note("$x$");
  await key("ArrowRight");
  await page.keyboard.type("\\fra");
  await wait(".cm-tooltip-autocomplete");
  await click(".cm-completionLabel:has-text('frac')");
  assert.equal(await saved(), "$\\fracx$");
  await note("start\n\n[TOC]\n\n# Heading\n\ntext[^1]\n\n[^1]: footnote");
  await click(".toc-link");
  await wait("#count:has-text('第 5 行')");
  await click(".footnote");
  await wait("#count:has-text('第 9 行')");
  await click(".backref");
  await wait("#count:has-text('第 7 行')");
  console.log("Authoring, lists, jumps and completions passed");
  await page.route("https://images.example/**", (route) =>
    route.fulfill({
      path: "src-tauri/icons/32x32.png",
      contentType: "image/png",
    }),
  );
  const originalURL = "https://images.example/" + "wide-".repeat(40) + "a.png";
  const nested =
    "- parent\n  - see it looks :\n![图](" +
    originalURL +
    ")\n    - child\n      ![图](" +
    originalURL +
    ")\n- next";
  await note(nested);
  await page.locator(".image img").nth(1).waitFor();
  const alignment = await page.evaluate(() => {
    const rows = document.querySelectorAll(".list-image");
    return [...rows].map((row) => {
      const range = document.createRange();
      range.selectNodeContents(row.previousElementSibling.lastChild);
      range.setStart(row.previousElementSibling.lastChild, 1);
      return (
        row.querySelector("img").getBoundingClientRect().left -
        range.getBoundingClientRect().left
      );
    });
  });
  assert.equal(alignment.length, 2);
  assert.ok(
    alignment.every((dx) => Math.abs(dx) < 2),
    String(alignment),
  );
  const preview = page.locator(".image img").nth(1);
  const originalImage = await preview.elementHandle();
  await preview.click();
  await wait(".image-source");
  const left = (await preview.boundingBox()).x;
  const lines = await page
    .locator(".image-source")
    .evaluate((el) => Array.from(el.getClientRects(), (rect) => rect.left));
  assert.ok(lines.length > 1 && lines.every((x) => Math.abs(x - left) < 2));
  await key("Backspace");
  assert.ok(await originalImage.evaluate((img) => img.isConnected));
  await type("two words");
  assert.ok(await originalImage.evaluate((img) => img.isConnected));
  await key("Control+z");
  await page.keyboard.type("https://images.example/new.png");
  assert.ok(await originalImage.evaluate((img) => img.isConnected));
  await key("Enter");
  await wait('.image img[src$="new.png"]');
  assert.equal(
    await saved(),
    nested.replace(
      "      ![图](" + originalURL,
      "      ![图](https://images.example/new.png",
    ),
  );
  await note(
    "表格\n\n| 甲 | 乙 |\n| --- | --- |\n| ![图](https://images.example/a.png) | 内容 |\n\n结束",
  );
  await wait("td img");
  await click("td:last-child");
  await page.keyboard.type("last");
  await key("Shift+Tab");
  assert.match(
    await page.locator("td:first-child input").inputValue(),
    /^!\[图\]/,
  );
  await key("Tab");
  await click("button:has-text('下方插行')");
  await wait("table tr:nth-child(3)");
  await click("tr:last-child td:last-child");
  await click("button:has-text('右侧插列')");
  await wait("tr:last-child td:nth-child(3)");
  await click("tr:last-child td:last-child");
  await click("button:has-text('删除列')");
  await click("tr:last-child td:last-child");
  await click("button:has-text('删除行')");
  assert.equal(
    await saved(),
    "表格\n\n| 甲 | 乙 |\n| --- | --- |\n| ![图](https://images.example/a.png) | last |\n\n结束",
  );
  await key("Control+o");
  await wait("td:has-text('last')");
  assert.ok(
    await page.locator("td img").evaluate((img) => img.naturalWidth > 0),
  );
  console.log("Cell editing, image, navigation and table structure passed");
  await key("Control+Shift+f");
  await page.locator("#workspace-search input").fill("目标");
  await click(".results button");
  await wait("#count:has-text('第 3 行')");
  await wait("#workspace-search mark:has-text('目标')");
  await click("#exit-search");
  await wait("#tree");
  await click("#sidebar");
  await key("Control+End");
  await type("草稿");
  await key("Control+t");
  await wait("#tabs");
  await type("另一份");
  await click("#tabs button:has-text('b.md')");
  await wait(".cm-line:has-text('目标段落草稿')");
  await click("#tabs button:has-text('未命名')");
  await wait(".cm-line:has-text('另一份')");
  await key("Control+p");
  await wait(".quick-open .result-heading:has-text('最近打开')");
  await wait(".quick-open .result-heading:has-text('最近工作区')");
  await key("Escape");
  console.log("Search and draft tab switching passed");
  await key("Control+w");
  await page.waitForSelector("#tabs", { state: "hidden" });
  await note("版本一");
  const tool = async (action) => {
    const category =
      action === "reading"
        ? "视图"
        : ["check-links", "upload"].includes(action)
          ? "工具"
          : "文件";
    await click('#groups > button:has-text("' + category + '")');
    if (action === "html") await click('[data-command="export"]');
    await click('[data-command="' + action + '"]');
  };
  await tool("autosave");
  await key("Control+End");
  await type("版本二");
  await page.waitForFunction(() => window.disk === "版本一版本二");
  await tool("history");
  await click("dialog button:has-text('字符')");
  await wait(".diff");
  await click("button:has-text('恢复到编辑区')");
  await wait(".cm-line:has-text('版本一')");
  await tool("autosave");
  await page.evaluate(() => {
    window.disk = "冲突";
    window.changed(null);
  });
  await click("#compare");
  await wait(".diff ins");
  await key("Escape");
  await click("#restore");
  await wait(".cm-line:has-text('冲突')");
  await key("Control+n");
  await type("崩溃副本");
  await page.waitForFunction(async () => {
    const { entries, createStore } =
      await import("/node_modules/idb-keyval/dist/index.js");
    return (await entries(createStore("ycant-drafts", "documents"))).some(
      ([, item]) => item.text === "崩溃副本",
    );
  });
  await page.reload();
  await click(".recovery-item button:has-text('崩溃副本')");
  await click("button:has-text('作为新草稿打开')");
  await wait(".cm-line:has-text('崩溃副本')");
  await page.evaluate(() => (window.choice = "保存"));
  await key("Control+n");
  assert.equal(await page.evaluate(() => window.disk), "崩溃副本");
  console.log(
    "Auto save, versions, diff, recovery and save-before-leaving passed",
  );
  await key("Control+w");
  await page.evaluate(() => (window.choice = "放弃修改"));
  await note("start");
  await key("Control+End");
  await tool("upload");
  await wait("#retry-upload");
  await type("!");
  await page.evaluate(() => (window.retry = true));
  await click("#retry-upload");
  await wait(".preview.image");
  await wait('#upload-message:has-text("成功上传 1 张图片")');
  await click("#close-notice");
  assert.equal(await saved(), "start!![图片](https://example.org/test.png)");
  assert.equal(await page.evaluate(() => window.picks), 1);
  await page.evaluate(() => (window.delay = true));
  await tool("upload");
  await page.waitForFunction(() => window.pending);
  await wait("#upload-progress");
  await click("#cancel-upload");
  assert.equal(await page.locator("#upload-notice").isVisible(), false);
  assert.ok(await page.evaluate(() => window.pending === window.cancelled));
  assert.doesNotMatch(await saved(), /cancelled/);
  const imageAction = async (label) => {
    await page.locator(".preview.image").first().click({ button: "right" });
    await click('.context-menu button:has-text("' + label + '")');
  };
  await imageAction("复制图片");
  await page.waitForFunction(async () =>
    (await navigator.clipboard.read()).some((item) =>
      item.types.includes("image/png"),
    ),
  );
  await imageAction("调整宽度");
  await page.locator("dialog input").fill("236");
  await key("Enter");
  await page.waitForSelector("dialog", { state: "detached" });
  assert.match(await saved(), /width="236"/);
  await imageAction("替换地址");
  await page.locator("dialog input").fill("pic.jpg");
  await key("Enter");
  await page.waitForSelector("dialog", { state: "detached" });
  assert.match(await saved(), /src="pic.jpg"/);
  await imageAction("复制地址");
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    "pic.jpg",
  );
  await imageAction("删除图片");
  assert.equal(await saved(), "start!");
  await note("[跳转](lost.md)\n");
  await key("Control+End");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/html", "<p>普通<strong>强调</strong></p>");
    document.querySelector(".cm-content").dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  assert.match(await saved(), /普通\*\*强调\*\*/);
  await tool("check-links");
  await wait("dialog p:has-text('异常 1')");
  await wait("dialog p:has-text('lost.md')");
  await key("Escape");
  console.log(
    "Upload retry, cancellation, image menu, rich paste and link check passed",
  );
  await note("中文 two words\n\n```rust\nfn main() {}\n```");
  await tool("reading");
  await page.selectOption("[name=theme]", "dark");
  await page.selectOption("[name=font]", "serif");
  await page.selectOption("[name=width]", "560");
  await page.locator("[name=size]").fill("19");
  await page.check("[name=numbers]");
  await page.uncheck("[name=wrap]");
  await page.check("[name=typewriter]");
  await key("Escape");
  await wait("html[data-theme=dark].numbers.typewriter.nowrap");
  assert.equal(
    await page
      .locator(".cm-scroller")
      .evaluate((el) => getComputedStyle(el).fontSize),
    "19px",
  );
  assert.equal(
    await page
      .locator(".cm-content")
      .evaluate((el) => getComputedStyle(el).maxWidth),
    "560px",
  );
  await wait("[data-number='1']");
  await click(".fold-code");
  await wait(".cm-foldPlaceholder");
  await key("Control+t");
  await click("#tabs button:has-text('a.md')");
  await wait(".cm-foldPlaceholder");
  await click(".fold-code");
  await wait(".code-line:has-text('main')");
  await key("Control+Home");
  await key("Shift+End");
  await wait("#count:has-text('选中 12 字符 · 2 汉字 · 2 英文词')");
  await key("F8");
  await page.waitForSelector("header", { state: "hidden" });
  await key("Escape");
  await wait("header");
  await tool("reading");
  await page.selectOption("[name=theme]", "system");
  await page.uncheck("[name=typewriter]");
  await key("Escape");
  await page.emulateMedia({ colorScheme: "light" });
  await wait("html[data-theme=light]");
  await key("Control+Shift+l");
  await note("# Long\n\n## Section\n\n" + "文字\n\n".repeat(150) + "末行");
  await click("#outline");
  await click(".fold");
  await page.locator(".cm-content").focus();
  await key("Control+End");
  await page.waitForFunction(
    () => document.querySelector(".cm-scroller").scrollTop > 1000,
  );
  await key("Control+t");
  await click("#tabs button:has-text('a.md')");
  await wait("#count:has-text('第 305 行')");
  await page.waitForFunction(
    () => document.querySelector(".cm-scroller").scrollTop > 1000,
  );
  assert.equal(
    await page.locator(".fold").getAttribute("aria-expanded"),
    "false",
  );
  console.log("Reading modes, cursor, scroll, folding and statistics passed");
  await note(
    "# 学术笔记\n\n出处[^1]\n\n[^1]: 资料来源\n\n[TOC]\n\n$\\alpha + 1$\n\n```mermaid\nflowchart LR\nA -->|提交| B\nB -.->|重试| A\n```\n\n<script>throw Error('unsafe')</script>\n\n" +
      "正文\n\n".repeat(120) +
      "尾页\n\n" +
      mixed +
      "\n\n`**示例 **`",
  );
  const chart = await wait(".diagram svg");
  const colors = await chart.evaluate((svg) => {
    const paint = (selector) => getComputedStyle(svg.querySelector(selector));
    return [
      paint('[data-node="B"] > g').stroke,
      paint('[data-feedback="true"]').stroke,
      paint('[data-label="1"] text').fill,
      paint('[data-label="0"] text').fill,
    ];
  });
  assert.deepEqual(colors, [
    "rgb(164, 93, 71)",
    "rgb(164, 93, 71)",
    "rgb(164, 93, 71)",
    "rgb(0, 0, 0)",
  ]);
  for (const kind of ["svg", "png"]) {
    await click(".diagram button:has-text('" + kind.toUpperCase() + "')");
    await page.waitForFunction((k) => window.exports?.[k], kind);
  }
  const data = async (k) =>
    Buffer.from(await page.evaluate((k) => window.exports[k], k));
  const exported = (await data("svg")).toString();
  assert.match(exported, /<style[^>]*>.*--pele-feedback/s);
  assert.match(exported, /--accent:\s*#a45d47/);
  const png = await data("png");
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  assert.ok(png.readUInt32BE(16) > 50);
  await tool("html");
  await wait("#status:has-text('已导出 HTML')");
  const html = (await data("html")).toString();
  for (const text of [
    "学术笔记",
    "资料来源",
    "<math",
    "data:image/svg+xml",
    "尾页",
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<script/);
  assert.ok(html.includes("<strong>执行取指"));
  assert.ok(html.includes("<strong>MMU</strong>"));
  assert.ok(html.includes("完成 </strong>"));
  assert.ok(
    html.includes(
      "完成<strong><code>VA -&gt; PA</code>（物理地址）</strong>转换",
    ),
  );
  assert.ok(html.includes("<code>**示例 **</code>"));
  await page.evaluate(
    () =>
      (window.print = () =>
        (window.printText =
          document.querySelector("article.output").textContent)),
  );
  await tool("print");
  await page.waitForFunction(() => window.printText?.includes("尾页"));
  console.log("HTML, Mermaid SVG/PNG and full-document print passed");
  await note("menu");
  const edit = async (action) => {
    await click("#groups > button:has-text('编辑')");
    await click('[data-command="' + action + '"]');
  };
  await edit("select-all");
  await edit("bold");
  assert.equal(await saved(), "**menu**");
  await edit("copy");
  await key("Control+End");
  await edit("paste");
  await wait("#count:has-text('12 字符')");
  assert.equal(await saved(), "**menu**menu");
  await note("MMU mmu MMU");
  await key("Control+Home");
  for (let i = 0; i < 3; i++) await key("Shift+ArrowRight");
  const top = async () =>
    (await page.locator(".cm-line").first().boundingBox()).y;
  const before = await top();
  await key("Control+f");
  await wait(".find-panel [main-field]:focus");
  assert.equal(await page.inputValue("[main-field]"), "MMU");
  await wait(".find-panel output:has-text('1/3')");
  await key("Enter");
  await wait(".find-panel output:has-text('2/3')");
  await key("Shift+Enter");
  await wait(".find-panel output:has-text('1/3')");
  await click('[title="区分大小写"]');
  await wait(".find-panel output:has-text('1/2')");
  await key("Control+h");
  assert.equal(await top(), before);
  await page.locator('[placeholder="替换为"]').fill("地址");
  await click('.find-panel button:has-text("全部替换")');
  await key("Escape");
  await wait(".cm-content:focus");
  assert.equal(await saved(), "地址 mmu 地址");
  await page.setViewportSize({ width: 400, height: 500 });
  await click("#menu-toggle");
  await click("#groups > button:has-text('搜索')");
  await click('[data-command="find"]');
  await wait(".find-panel [main-field]:focus");
  assert.equal(await page.locator(".find-panel").count(), 1);
  assert.ok(
    await page
      .locator(".find-panel")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await key("Escape");
  await page.setViewportSize({ width: 980, height: 700 });
  console.log("Floating find, navigation, replace and compact menu passed");

  await page.addInitScript(() => {
    window.emptyWorkspace = true;
  });
  await page.reload();
  await wait(".cm-content:focus");
  await click("#sidebar");
  await wait("#empty-tree");
  const tree = page.locator("#tree");
  await tree.click({ button: "right", position: { x: 10, y: 60 } });
  await click('.context-menu:popover-open button:has-text("快速打开")');
  await wait('.quick-open button:has-text("面经.md")');
  assert.doesNotMatch(
    await page.locator(".quick-open").innerText(),
    /\\\\\?\\/,
  );
  await key("ArrowDown");
  await wait(".quick-open input:focus");
  await type("面经");
  await wait(".quick-open mark");
  await key("Escape");
  await tree.click({ button: "right", position: { x: 10, y: 60 } });
  await click('.context-menu:popover-open button:has-text("工作区全文搜索")');
  await wait("#workspace-search input:focus");
  assert.equal(await page.evaluate(() => window.emptyWorkspace), false);
  await click("#exit-search");
  await wait("#folder");
  assert.equal(await page.locator("#quick").isVisible(), false);
  await tree.click({ button: "right", position: { x: 10, y: 80 } });
  for (const label of ["快速打开", "工作区全文搜索", "新建笔记"])
    await wait('.context-menu:popover-open button:has-text("' + label + '")');
  await key("Escape");
  console.log(
    "Empty tree, recent Windows paths, workspace selection and context menus passed",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
