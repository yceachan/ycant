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
          case "open_note":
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
            return "放弃修改";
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
          case "folder":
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
    await click("#open");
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
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
