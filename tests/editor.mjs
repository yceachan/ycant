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
      invoke: async (command, args) => {
        if (command === "open_note")
          return { path: "中文 目录/测试.md", text: window.saved };
        if (command === "save_note") {
          if (window.fail) throw Error("磁盘只读");
          window.saved = args.text;
          return args.saveAs ? "另存.md" : "测试.md";
        }
        if (command === "plugin:dialog|message" && args.title === "上传图片")
          return window.allowUpload ? "上传" : "取消";
        if (command === "plugin:dialog|message")
          return window.discard ? "放弃修改" : "继续编辑";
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
        if (command === "open_entry")
          return { path: args.path, text: "已打开" };
        if (command === "upload_image") {
          if (args?.image) window.received = args;
          if (window.badUpload) throw Error("上传失败");
          return "https://images.example/a(b).png";
        }
        if (command === "new_note") return;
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
  const click = (id) => page.locator("#" + id).click();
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
  await page.keyboard.insertText("[");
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
  await wait(".cm-search");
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
  await page.keyboard.type("$$");
  await key("Enter");
  await page.keyboard.insertText("\\frac{1}{2}");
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
  assert.equal(await page.locator("#headings button").count(), 2);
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
  await click("outline");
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
  await click("new");
  await page.evaluate(() => {
    window.pasteImage = (allowed) => {
      window.allowUpload = allowed;
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File([new Uint8Array([1, 2, 3])], "clip.png", {
          type: "image/png",
        }),
      );
      document
        .querySelector(".cm-content")
        .dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
    };
    pasteImage(false);
  });
  await page.waitForFunction(() => !document.querySelector("#upload").disabled);
  assert.equal(await page.evaluate(() => window.received), undefined);
  await page.evaluate(() => pasteImage(true));
  await wait(".image img");
  assert.deepEqual(await page.evaluate(() => window.received), {
    image: [1, 2, 3],
    extension: "png",
  });
  await page.evaluate(() => (window.badUpload = true));
  await click("upload");
  await wait("#status.error");
  assert.match(await page.locator("#status").innerText(), /上传失败/);
  console.log(
    "Nested lists, math, outline, file navigation, code copy and upload passed",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Round trip, diagrams, IME, clipboard, history, find, cursor, scroll and save errors passed",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
