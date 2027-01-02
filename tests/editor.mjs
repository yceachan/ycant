import { createServer, preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 4173 } });
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 980, height: 1220 },
  permissions: ["clipboard-read", "clipboard-write"],
});
const errors = [];
page.on("pageerror", (e) => {
  console.error(e);
  errors.push(e.message);
});
page.setDefaultTimeout(6000);
try {
  const original =
    [
      "\ufeff# 实验",
      "",
      "一段 **加粗** 和 $x^2$。  ",
      "",
      "- 列表项",
      "",
      "| 表格 | 数据 |",
      "| --- | --- |",
      "| A | B |",
      "",
      "```mermaid",
      "graph LR",
      "alpha --> beta",
      "```",
      "",
      "```mermaid",
      "graph TD",
      "two --> three",
      "```",
      "",
      "自定义 :::raw",
    ].join("\r\n") + "\n";
  await page.addInitScript((text) => {
    window.original = text;
    window.saved = text;
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (command, args) => {
        if (command === "watch_note") {
          window.notifyChange = args.onChange.onmessage;
          return;
        }
        if (command === "read_current") return window.saved;
        if (command === "open_note")
          return { path: "中文 目录/测试.md", text: window.saved };
        if (command === "save_note") {
          if (window.fail) throw Error("磁盘只读");
          if (
            !args.saveAs &&
            args.expected !== window.saved &&
            window.notifyChange
          )
            return { disk: window.saved };
          window.saved = args.text;
          return args.saveAs ? "另存.md" : "测试.md";
        }
        if (command === "plugin:dialog|message" && args.title === "上传图片")
          throw Error("unexpected upload confirmation");
        if (command === "plugin:dialog|message")
          return window.discard ? "放弃修改" : "继续编辑";
        if (["watch_tree", "recent", "activate_note"].includes(command)) return;
        if (command === "folder")
          return args.path
            ? {
                path: "/notes/sub",
                entries: [
                  {
                    path: "/notes/sub/book.md",
                    name: "book.md",
                    directory: false,
                  },
                ],
              }
            : {
                path: "/notes",
                entries: [{ path: "/notes/sub", name: "sub", directory: true }],
              };
        if (command === "open_entry") {
          window.saved = "已打开";
          return { path: args.path, text: window.saved };
        }
        if (command === "upload_local_image") {
          (window.uploads ??= []).push(args.name);
          if (args.name === "lost.png") throw Error("图片不存在");
          return "https://images.example/" + args.name;
        }
        if (command === "pick_image") return ["png", [1, 2, 3]];
        if (command === "cancel_upload") return;
        if (command === "upload_image") {
          if (args?.image)
            window.received = { image: args.image, extension: args.extension };
          if (window.badUpload) throw Error("上传失败");
          return "https://images.example/a(b).png";
        }
        if (command === "new_note") {
          window.notifyChange = undefined;
          return;
        }
        throw Error(command);
      },
    };
  }, original);
  // The dev server must load the engine's CommonJS dependency and its worker.
  const dev = await createServer({ server: { host: "127.0.0.1", port: 0 } });
  try {
    await dev.listen();
    await page.goto(dev.resolvedUrls.local[0]);
    await page.waitForSelector("[data-node=two]", { timeout: 15000 });
    await page.goto(server.resolvedUrls.local[0]);
  } finally {
    await dev.close();
  }
  const wait = (selector) => page.waitForSelector(selector);
  const key = (k) => page.keyboard.press(k);
  async function click(id) {
    const menu = ["open", "save", "new", "as"].includes(id)
      ? "文件"
      : ["undo", "redo"].includes(id)
        ? "编辑"
        : ["upload", "upload-all"].includes(id)
          ? "工具"
          : null;
    if (!menu) return page.locator("#" + id).click();
    await page.locator("#groups > button", { hasText: menu }).click();
    await page.locator('[data-command="' + id + '"]').click();
  }
  async function copySelection() {
    await key("Control+c");
    return page.evaluate(() => navigator.clipboard.readText());
  }
  await wait("[data-node=two]");
  await wait(".katex");
  await wait("table");
  await click("save");
  assert.equal(await page.evaluate(() => saved), original);
  await page.evaluate(
    () => (window.second = document.querySelector("[data-node=two]")),
  );
  await page.locator("[data-node=alpha]").click();
  await wait(".editing");
  await page.locator(".editing").filter({ hasText: "alpha" }).click();
  await key("End");
  await page.keyboard.type("[");
  await key("Delete"); // Remove the paired ] to leave an unfinished node.
  await wait(".diagnostic:not(:empty)");
  assert.equal(await page.locator("[data-node=beta]").count(), 1);
  await page.keyboard.insertText("中文]");
  await wait('[data-node=beta]:has-text("中文")');
  assert.equal(
    await page.evaluate(
      () => second === document.querySelector("[data-node=two]"),
    ),
    true,
  );
  await key("Control+s");
  const edited = original.replace("alpha --> beta", "alpha --> beta[中文]");
  assert.equal(await page.evaluate(() => saved), edited);
  await click("open");
  await wait('[data-node=beta]:has-text("中文")');
  await click("mode");
  await wait('.cm-line:has-text("alpha --> beta")');
  await key("Control+End");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "zhong",
    selectionStart: 5,
    selectionEnd: 5,
  });
  await cdp.send("Input.insertText", { text: "中" });
  await key("Control+s");
  assert.equal(await page.evaluate(() => saved), edited + "中");
  await key("Shift+ArrowLeft");
  await key("Control+c");
  await key("ArrowRight");
  await key("Control+v");
  await page.waitForFunction(() =>
    document.querySelector("#name").textContent.includes("●"),
  );
  await click("undo");
  await click("redo");
  await click("new");
  assert.match(await page.title(), /测试/);
  await page.evaluate(() => (window.fail = true));
  await click("save");
  await wait("#status.error");
  assert.match(await page.title(), /●/);
  await page.evaluate(() => (window.fail = false));
  await click("as");
  assert.equal(await page.evaluate(() => saved), edited + "中中");
  await click("find");
  await wait(".find-panel [main-field]:focus");
  await key("Escape");
  await click("new");
  await wait(".cm-placeholder");
  await page.keyboard.insertText("```mermaid\ngraph TD\nA[\n```\n\nEnd");
  await wait(".diagnostic:not(:empty)");
  assert.match(await page.locator(".cm-content").innerText(), /A\[/);
  await page.evaluate(() => (window.discard = true));
  await click("new");
  const prefix = "正文段落\n\n".repeat(90);
  await page.keyboard.insertText(
    prefix + "```mermaid\ngraph TD\nA --> B\n```\n\nEnd",
  );
  await wait("[data-node=B]");
  await page.locator("[data-node=A]").click();
  await page.locator(".editing").filter({ hasText: "A --> B" }).click();
  await key("End");
  const scroll = () =>
    page.locator(".cm-scroller").evaluate((el) => el.scrollTop);
  const top = await scroll();
  assert.ok(top > 0);
  await page.keyboard.insertText("[刷新]");
  await wait('[data-node=B]:has-text("刷新")');
  assert.ok(Math.abs((await scroll()) - top) < 2);
  await page.keyboard.insertText(" --> C");
  await key("Control+s");
  assert.equal(
    await page.evaluate(() => saved),
    prefix + "```mermaid\ngraph TD\nA --> B[刷新] --> C\n```\n\nEnd",
  );
  await key("Control+n");
  await wait(".cm-placeholder");
  assert.equal(await page.locator(".diagram").count(), 0);
  assert.equal(await page.locator("#panel").isVisible(), false);
  await page.keyboard.type("# ");
  assert.equal(await page.locator("#panel").isVisible(), false);
  await page.keyboard.type("Test");
  await wait(".outline-label");
  await key("Control+a");
  await key("Backspace");
  assert.equal(await page.locator("#panel").isVisible(), false);
  assert.equal(await page.locator("#headings").textContent(), "");
  await page.keyboard.type("- ");
  await wait(".list-item");
  assert.equal(
    await page
      .locator(".list-item .bullet")
      .evaluate((el) => getComputedStyle(el, "::before").content),
    '"•"',
  );
  await page.keyboard.insertText("一级");
  await key("Enter");
  await key("Tab");
  await page.keyboard.insertText("二级");
  await key("Enter");
  await key("Tab");
  await page.keyboard.insertText("三级");
  await wait(".depth-2");
  await key("Enter");
  await key("Shift+Tab");
  await page.keyboard.insertText("次级");
  await key("Enter");
  await key("Enter");
  await key("Enter");
  await page.keyboard.insertText("正文");
  await key("Control+s");
  assert.equal(
    await page.evaluate(() => saved),
    "- 一级\n  - 二级\n    - 三级\n  - 次级\n正文",
  );
  await click("new");
  await page.keyboard.type("([");
  assert.equal(await page.locator(".cm-content").innerText(), "([])");
  await key("Backspace");
  await page.keyboard.type("x)");
  await page.keyboard.insertText("（");
  assert.equal(await page.locator(".cm-content").innerText(), "(x)（）");
  await page.keyboard.insertText("文");
  await page.keyboard.insertText("）");
  await click("save");
  assert.equal(await page.evaluate(() => saved), "(x)（文）");
  await click("new");
  await page.keyboard.type("$\\frac{");
  await wait(".math-tip .math-error");
  assert.equal(
    await page.locator(".math-tip").textContent(),
    "Error: Missing argument for \\frac",
  );
  await key("End");
  await wait(".math.math-error");
  assert.equal(await page.locator(".math-tip").count(), 0);
  await click("save");
  assert.equal(await page.evaluate(() => saved), "$\\frac{}$");
  await page.locator(".math-error").click();
  await wait(".math-tip .math-error");
  await key("End");
  await key("ArrowLeft");
  await key("ArrowLeft");
  await page.keyboard.type("1");
  await key("ArrowRight");
  await page.keyboard.type("{2");
  // CodeMirror mounts tooltips offscreen until its first layout pass.
  await wait(".math-tip.cm-tooltip-below .mfrac");
  const tip = await page.locator(".math-tip").boundingBox();
  const formula = await page.locator(".math-source").boundingBox();
  assert.ok(tip.y > formula.y + formula.height);
  assert.ok(
    Math.abs(tip.x + tip.width / 2 - formula.x - formula.width / 2) < 3,
  );
  await click("mode");
  assert.equal(await page.locator(".math-tip").count(), 0);
  await click("mode");
  await wait(".math-tip .mfrac");
  await key("End");
  await wait(".math .mfrac");
  await click("save");
  assert.equal(await page.evaluate(() => saved), "$\\frac{1}{2}$");
  await click("new");
  await page.keyboard.type("$$");
  await key("Enter");
  await page.keyboard.insertText("\\frac{1}{2}");
  await wait(".math-tip .katex-display");
  await key("Control+End");
  await wait(".display .katex-display");
  await key("Control+s");
  assert.equal(await page.evaluate(() => saved), "$$\n\\frac{1}{2}\n$$");
  await click("new");
  const code = 'const value = "<img>";\n// 复制';
  await page.keyboard.insertText(
    "# 调试\n\n## 数据\n\n分数 $\\frac{1}{2}$\n$$ \\frac{1}{2} $$\n\n```js\n" +
      code +
      "\n```\n\n```text\n# 跳过\n- foo\n```\n\nEnd",
  );
  await wait(".math .katex");
  await wait(".display .katex-display");
  await wait(".hljs-keyword");
  assert.equal(await page.locator("#headings .outline-label").count(), 2);
  assert.equal(await page.locator(".list-item").count(), 0);
  await page.locator(".copy").first().click();
  await wait(".copy:has-text('已复制')");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await page.locator("#headings button").last().click();
  assert.match(await page.locator("#count").innerText(), /第 3 行/);
  await key("End");
  await page.keyboard.insertText("源");
  await wait("#headings button:has-text('数据源')");
  await click("files");
  await page.locator("#entries button").first().click();
  await wait("#entries .note");
  await page.evaluate(() => (window.discard = false));
  await page.locator("#entries .note").click();
  assert.match(await page.title(), /未命名/);
  await page.evaluate(() => (window.discard = true));
  await page.locator("#entries .note").click();
  await wait(".cm-line:has-text('已打开')");
  assert.equal(await page.locator("#outline").isVisible(), false);
  assert.equal(await page.locator("#files").isVisible(), true);
  await key("Control+End");
  await page.route("https://images.example/**", (route) =>
    route.fulfill({
      path: "src-tauri/icons/32x32.png",
      contentType: "image/png",
    }),
  );
  await click("upload");
  await wait(".image img");
  await key("Control+s");
  assert.equal(
    await page.evaluate(() => saved),
    "已打开![图片](https://images.example/a%28b%29.png)",
  );
  await page.locator(".image img").click();
  await page.keyboard.insertText("https://images.example/new.png");
  await key("Enter");
  await wait('.image img[src$="new.png"]');
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    "已打开![图片](https://images.example/new.png)",
  );
  await click("new");
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array([1, 2, 3])], "clip.png", {
        type: "image/png",
      }),
    );
    document.querySelector(".cm-content").dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await wait(".image img");
  assert.deepEqual(await page.evaluate(() => window.received), {
    image: [1, 2, 3],
    extension: "png",
  });
  await page.locator(".cm-content").evaluate((content) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "drop.jpg", { type: "image/jpeg" }));
    const { x, y } = content.getBoundingClientRect();
    for (const type of ["dragover", "drop"])
      content.dispatchEvent(
        new DragEvent(type, {
          dataTransfer,
          clientX: x + 50,
          clientY: y + 38,
          bubbles: true,
          cancelable: true,
        }),
      );
  });
  await page.locator(".image img").nth(1).waitFor();
  assert.equal(await page.evaluate(() => window.received.extension), "jpeg");
  await page.evaluate(() => (window.badUpload = true));
  await click("upload");
  await wait("#status.error");
  assert.match(await page.locator("#status").innerText(), /上传失败/);
  console.log(
    "Nested lists, math, outline, file navigation, code copy and upload passed",
  );
  const width = () => page.locator("#panel").evaluate((el) => el.offsetWidth);
  const oldWidth = await width();
  const divider = await page.locator("#splitter").boundingBox();
  await page.mouse.move(divider.x + 4, divider.y + 60);
  await page.mouse.down();
  await page.mouse.move(divider.x + 104, divider.y + 65, { steps: 4 });
  await page.mouse.up();
  await click("files");
  assert.equal(await width(), oldWidth + 100);
  await page.locator("#splitter").focus();
  await key("ArrowLeft");
  assert.equal(await width(), oldWidth + 84);
  await page.mouse.move(divider.x + 88, divider.y + 60);
  await page.mouse.down();
  await page.mouse.move(divider.x + 4, divider.y + 60);
  await page.mouse.up();

  const images = [
    "# 图册",
    '[手册](<old.md> "标题")',
    '![截图](a%20b.png "说明") ![同图](a%20b.png)',
    "![旧图](https://images.example/old.png) ![丢失](lost.png)",
    "",
    '<img alt="样图 src=skip.png" src="test.jpg">',
    "",
    "![引用][ref]",
    "",
    "[ref]: ref.gif",
    "",
    "`![代码](skip.png)`",
    "```md",
    "![忽略](skip.png)",
    "```",
    "末尾",
  ].join("\r\n");
  await page.evaluate((text) => (window.saved = text), images);
  await click("open");
  await click("outline");
  await page.locator(".link.editable").click();
  await page.keyboard.insertText("new.md");
  await key("Enter");
  await page.locator(".image").filter({ hasText: "样图" }).click();
  await page.keyboard.insertText("updated.jpg");
  await key("Enter");
  await click("save");
  const changed = images
    .replace("old.md", "new.md")
    .replace("test.jpg", "updated.jpg");
  assert.equal(await page.evaluate(() => saved), changed);
  await click("upload-all");
  await wait("#status.error");
  assert.match(
    await page.locator("#status").innerText(),
    /已上传 3 张，更新 4 处，1 张失败.*lost.png/,
  );
  assert.deepEqual(await page.evaluate(() => window.uploads.sort()), [
    "a b.png",
    "lost.png",
    "ref.gif",
    "updated.jpg",
  ]);
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    changed
      .replaceAll("a%20b.png", "https://images.example/a%20b.png")
      .replace("updated.jpg", "https://images.example/updated.jpg")
      .replace("ref.gif", "https://images.example/ref.gif"),
  );
  assert.match(
    await page.locator("#upload-message").innerText(),
    /成功上传 3 张图片，替换 4 处地址，1 张失败/,
  );
  await click("undo-upload");
  assert.equal(await page.locator("#upload-notice").isVisible(), false);
  await click("save");
  assert.equal(await page.evaluate(() => saved), changed);

  await click("new");
  await page.keyboard.insertText("- 上级\n  > [!note]");
  await key("Enter");
  await page.keyboard.insertText("``` rust");
  await key("Enter");
  await page.keyboard.insertText("```");
  await key("Control+s");
  const empty = "- 上级\n  > [!note]\n  > ``` rust\n  > ```";
  assert.equal(await page.evaluate(() => saved), empty);
  await page.locator(".fence-start").click();
  await key("End");
  await key("Enter");
  await page.keyboard.insertText("fn main() {");
  await key("Enter");
  await key("Tab");
  await page.keyboard.insertText("let a = 1;");
  await key("Enter");
  await page.keyboard.insertText("let b = 2;");
  await key("Enter");
  await key("Shift+Tab");
  await page.keyboard.insertText("}");
  await key("Control+Home");
  await click("save");
  const rust = "fn main() {\n  let a = 1;\n  let b = 2;\n}";
  assert.equal(
    await page.evaluate(() => saved),
    empty.replace(
      "rust\n",
      "rust\n  > " + rust.replaceAll("\n", "\n  > ") + "\n",
    ),
  );
  assert.equal(await page.locator(".alert .hljs-keyword").count(), 3);
  assert.equal(
    await page
      .locator(".alert.fence-start")
      .innerText()
      .then((s) => s.trim()),
    "rust",
  );
  assert.deepEqual(await page.locator(".alert").allTextContents(), [
    "Note",
    "rust",
    ...rust.split("\n"),
    "",
  ]);
  await page.locator(".alert .copy").click();
  await wait(".copy:has-text('已复制')");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), rust);
  await page.locator(".alert .hljs-keyword").first().click();
  await key("Control+a");
  assert.equal(await copySelection(), rust);
  console.log(
    "Direct URL editing, local image uploads, resize and nested Rust input passed",
  );
  await click("new");
  const title = "多通道采样记录与传输路径的连续测量和数据校准";
  const quoted = "/* begin\n   end */\n\nconst sample = 42;";
  const article = [
    "---",
    "title: 测试",
    "# YAML comment",
    "tags: [adc, dac]",
    "---",
    "",
    "# " + title,
    "",
    "## 记录",
    "",
    "### 采样",
    "",
    "> [!note]",
    ">",
    "> **读数**",
    ">",
    "> ```js",
    ...quoted.split("\n").map((row) => "> " + row),
    "> ```",
    "",
    "---",
    "",
    "> [!WARNING] 量程",
    "> 检查",
    "",
    "```mermaid",
    "flowchart LR",
    "A[模拟信号输入] --> B[传感器调理电路] --> C[模拟数字转换器] --> D[采样结果存储] --> E[上位机数据分析]",
    "```",
    "",
    "## 结束",
    "",
    "End",
  ].join("\r\n");
  await page.evaluate((text) => (window.saved = text), article);
  await click("open");
  await wait(".metadata .hljs-attr");
  assert.deepEqual(await page.locator(".outline-label").allTextContents(), [
    title,
    "记录",
    "采样",
    "结束",
  ]);
  const root = page.locator(".level-1 .outline-label");
  assert.ok(
    await root.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.clientHeight > 40,
    ),
  );
  await wait(".alert-note .alert-title:has-text('Note')");
  await wait(".alert-warning .alert-title:has-text('Warning')");
  await wait(".alert .hljs-number");
  assert.doesNotMatch(
    (await page.locator(".alert").allTextContents()).join(""),
    />|!note|!WARNING/,
  );
  await page.locator(".alert .copy").click();
  await wait(".copy:has-text('已复制')");
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    quoted,
  );
  assert.equal(await page.locator(".rule").count(), 1);
  await page.locator(".rule").click();
  await wait(".cm-line:not(.metadata):has-text('---')");
  await click("mode");
  await wait(".cm-line:has-text('[!note]')");
  assert.equal(await page.locator(".metadata").count(), 0);
  await key("Control+End");
  await click("mode");
  await wait(".rule");
  await wait("[data-node=E]");
  await page.setViewportSize({ width: 400, height: 950 });
  const chart = page.locator(".diagram svg").first();
  await page.waitForFunction(() => {
    const svg = document.querySelector(".diagram svg");
    return (
      svg &&
      svg.clientWidth > 0 &&
      svg.clientWidth <= 360 &&
      svg.clientWidth < svg.viewBox.baseVal.width
    );
  });
  const fits = () =>
    chart.evaluate(
      (el) => el.parentElement.scrollWidth === el.parentElement.clientWidth,
    );
  assert.ok(await fits());
  await page.locator(".diagram button:has-text('原寸')").click();
  assert.equal(await fits(), false);
  assert.ok(
    await page
      .locator(".cm-scroller")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page.locator(".diagram button:has-text('全图')").click();
  assert.ok(await fits());
  await page.setViewportSize({ width: 980, height: 1220 });
  await wait(".outline-label");
  await click("save");
  assert.equal(await page.evaluate(() => saved), article);
  await page.locator(".level-3 .outline-label").click();
  const branch = page.locator(".level-2 .fold");
  await branch.click();
  assert.equal(
    await page.locator(".level-3 .outline-label").isVisible(),
    false,
  );
  assert.equal(
    await page.locator("#headings [aria-current]").textContent(),
    "记录",
  );
  await page.locator(".level-1 .fold").click();
  assert.equal(await page.locator(".outline-label:visible").count(), 1);
  await page.locator(".level-1 .fold").click();
  await root.click();
  await key("End");
  await page.keyboard.insertText("一");
  assert.equal(await branch.getAttribute("aria-expanded"), "false");
  await branch.click();
  await page.locator(".level-3 .outline-label").click();
  assert.match(await page.locator("#count").innerText(), /第 11 行/);
  console.log(
    "Front matter, quoted fences, alerts, rules, narrow diagrams and outline folding passed",
  );
  await click("new");
  const body = "first line\n\n  last line";
  const sequence =
    "sequenceDiagram\n  autonumber\n  A->>B: hello\n  Note over B: received";
  const sample = [
    "上文",
    "",
    "```text",
    body,
    "```",
    "",
    "下文",
    "",
    "```mermaid",
    sequence,
    "```",
    "",
    "末尾",
  ].join("\n");
  await page.keyboard.insertText(sample);
  await wait(".pele-sequence .pele-actor");
  const stroke = await page
    .locator(".pele-lifeline")
    .first()
    .evaluate((e) => getComputedStyle(e).stroke);
  assert.notEqual(stroke, "none");
  const start = await page.locator(".code-line").nth(1).boundingBox();
  const outside = await page
    .locator(".cm-line")
    .filter({ hasText: "下文" })
    .boundingBox();
  await page.mouse.move(start.x + 18, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(outside.x + 30, outside.y + outside.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  assert.equal(await copySelection(), body);
  await page.locator(".code-line").nth(3).click();
  await key("Control+a");
  await key("Control+a");
  assert.equal(await copySelection(), body);
  await page.keyboard.insertText("replacement");
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    sample.replace(body, "replacement"),
  );
  await page.locator(".pele-actor").first().click();
  await wait(".editing");
  await key("Control+a");
  assert.equal(await copySelection(), sequence);
  await page.locator(".cm-line").filter({ hasText: "上文" }).click();
  await key("Control+a");
  assert.equal(await copySelection(), sample.replace(body, "replacement"));
  console.log(
    "Code drag boundaries, local select-all and mounted sequence colors passed",
  );
  const changeDisk = (text) =>
    page.evaluate((value) => {
      window.saved = value;
      window.notifyChange(null);
    }, text);
  await click("mode");
  await changeDisk("\ufeff# 外部修改\r\n正文");
  await wait(".outline-label:has-text('外部修改')");
  assert.equal(
    await page.locator("#mode").getAttribute("aria-pressed"),
    "true",
  );
  assert.doesNotMatch(await page.title(), /●/);
  await key("Control+End");
  await page.keyboard.insertText("本地");
  await changeDisk("外部写入");
  await wait("#conflict");
  await key("Control+s");
  assert.equal(await page.evaluate(() => saved), "外部写入");
  await wait(".cm-line:has-text('正文本地')");
  await click("overwrite");
  assert.equal(
    await page.evaluate(() => saved),
    "\ufeff# 外部修改\r\n正文本地",
  );
  assert.equal(await page.locator("#conflict").isVisible(), false);
  await page.keyboard.insertText("继续修改");
  // Ctrl+S can arrive before the OS sends a change event.
  await page.evaluate(() => (window.saved = "第二次外部写入"));
  await key("Control+s");
  await wait("#conflict");
  await page.evaluate(() => (window.saved = "最新版本"));
  await click("restore");
  await wait(".cm-line:has-text('最新版本')");
  assert.doesNotMatch(await page.title(), /●/);
  assert.equal(await page.locator("#conflict").isVisible(), false);
  console.log("External reload, conflict, overwrite and restore passed");
  const footerAtBottom = async () =>
    assert.ok(
      await page
        .locator("footer")
        .evaluate(
          (el) => Math.abs(el.getBoundingClientRect().bottom - innerHeight) < 1,
        ),
    );
  await footerAtBottom();
  await page.evaluate(() => (window.discard = false));
  await changeDisk(null);
  await wait("#missing");
  await key("Control+Home");
  await wait("#status:has-text('已删除')");
  await footerAtBottom();
  for (const id of ["new", "open", "close"]) {
    await click(id);
    await wait("#missing");
    await wait(".cm-line:has-text('最新版本')");
  }
  // Another writer wins the race with explicit recreation.
  await page.evaluate(() => (window.saved = "替代文件"));
  await click("recreate");
  await wait("#conflict");
  await footerAtBottom();
  assert.equal(await page.evaluate(() => saved), "替代文件");
  await wait(".cm-line:has-text('最新版本')");
  await click("restore");
  await wait(".cm-line:has-text('替代文件')");
  await footerAtBottom();
  await changeDisk(null);
  await wait("#missing");
  await key("Control+s");
  await page.waitForFunction(() => window.saved === "替代文件");
  assert.equal(await page.locator("#missing").isVisible(), false);
  await page.evaluate(() => (window.saved = null));
  await click("new");
  await wait("#missing");
  await click("save-copy");
  await wait("#name:has-text('另存.md')");
  assert.equal(await page.evaluate(() => saved), "替代文件");

  // Hold the native command while sending real keyboard input to the old view.
  async function delay(command) {
    await page.evaluate((name) => {
      const api = window.__TAURI_INTERNALS__;
      const invoke = api.invoke;
      api.invoke = async (cmd, args) => {
        if (cmd !== name) return invoke(cmd, args);
        api.invoke = invoke;
        await new Promise((resolve) => (window.resume = resolve));
        delete window.resume;
        return invoke(cmd, args);
      };
    }, command);
  }
  await delay("open_note");
  await click("open");
  await page.waitForFunction(() => window.resume !== undefined);
  await page.keyboard.type("lost-input");
  assert.doesNotMatch(
    await page.locator(".cm-content").innerText(),
    /lost-input/,
  );
  await page.evaluate(() => {
    window.saved = "文档 B";
    window.resume();
  });
  await wait(".cm-line:has-text('文档 B')");
  await key("Control+End");
  await page.keyboard.insertText("可读写");
  await click("save");
  assert.equal(await page.evaluate(() => saved), "文档 B可读写");

  await delay("upload_image");
  await click("upload");
  await page.waitForFunction(() => window.resume !== undefined);
  await changeDisk("重载正文");
  await wait(".cm-line:has-text('重载正文')");
  await page.evaluate(() => window.resume());
  await page.waitForSelector("#upload:enabled", { state: "attached" });
  await click("save");
  assert.equal(await page.evaluate(() => saved), "重载正文");
  console.log(
    "Missing file, concurrent recreation, slow open and stale upload passed",
  );

  const quotedCode = "> [!note]\n> ```rust\n> old\n> ```\n";
  const pasted = "fn test() {\n\n  call();\n}";
  await changeDisk(quotedCode);
  await wait(".code-line:has-text('old')");
  await page.locator(".code-line:has-text('old')").click();
  await key("Control+a");
  await page.evaluate((text) => navigator.clipboard.writeText(text), pasted);
  await key("Control+v");
  await wait(".code-line:has-text('call')");
  await key("Control+a");
  assert.equal(await copySelection(), pasted);
  await key("Tab");
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    quotedCode.replace("old", "  fn test() {\n> \n>     call();\n>   }"),
  );
  await key("Shift+Tab");
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    quotedCode.replace("old", pasted.replaceAll("\n", "\n> ")),
  );

  const emptyFence = "```rust\n```\n";
  await changeDisk(emptyFence);
  await wait(".fence-start:not(.alert)");
  await page.locator(".fence-start").click();
  await key("Control+a");
  assert.doesNotMatch(await page.title(), /●/);
  await page.keyboard.type("abc");
  await click("save");
  assert.equal(await page.evaluate(() => saved), "```rust\nabc\n```\n");
  const refs = "[文档][id] 和 [另一处][id]\n\n[id]: old.md\n";
  await changeDisk(refs);
  await wait(".link.editable");
  await page.locator(".link.editable").last().click();
  await page.keyboard.insertText("new.md");
  await key("Enter");
  await page.keyboard.insertText("。");
  await key("Control+End");
  await key("ArrowLeft");
  await key("Enter");
  await click("save");
  assert.equal(
    await page.evaluate(() => saved),
    "[文档][id] 和 [另一处][id]。\n\n[id]: new.md\n\n",
  );
  console.log(
    "Quoted paste, multiline indent, empty code and reference editing passed",
  );
  // Compound flowcharts follow the edges even when groups are declared in reverse.
  await changeDisk(
    [
      "```mermaid",
      "flowchart LR",
      "subgraph last",
      "direction TD",
      "C --> Z",
      "end",
      "subgraph middle",
      "B --> D",
      "end",
      "subgraph first",
      "A",
      "end",
      "A -->|send| B",
      "D --> C",
      "C -.->|retry| A",
      "```",
      "",
    ].join("\n"),
  );
  await wait("[data-node=Z]");
  const [a, b, d, c, z] = await page.evaluate(() =>
    ["A", "B", "D", "C", "Z"].map((id) => {
      const { x, y, width, height } = document
        .querySelector('[data-node="' + id + '"]')
        .getBBox();
      return { x: x + width / 2, y: y + height / 2 };
    }),
  );
  assert.ok(a.x < b.x && b.x < d.x && d.x < c.x);
  assert.ok([b, d, c].every((point) => point.y === a.y));
  assert.ok(c.x === z.x && c.y < z.y);
  console.log("Compound Mermaid layout through the editor passed");
  assert.deepEqual(errors, []);
  console.log(
    "Round trip, diagrams, IME, clipboard, history, find, cursor, scroll and save errors passed",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
